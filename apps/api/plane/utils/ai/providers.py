# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""One way to ask three AI providers, each through its own package.

Text people wrote goes into the one user message, as JSON. The instructions are ours alone.
Errors keep the kind of problem and nothing else: providers repeat part of the key in theirs.
"""

# Python imports
import json
import logging
import os
from contextlib import contextmanager
from dataclasses import dataclass

# Third party imports
import httpx

# Module imports
from plane.db.models import AIProvider
from plane.license.utils.instance_value import get_configuration_value

logger = logging.getLogger("plane.api")

MAX_ANSWER_TOKENS = 16000
MODELS_TIMEOUT = 20
# For a question that wasn't answered in time. It may have been billed, so count rather too much than too little
BYTES_A_TOKEN = 3
TOKENS_A_SECOND = 100

# How the server's own settings name the providers
SERVER_PROVIDERS = {"anthropic": AIProvider.CLAUDE, "openai": AIProvider.OPENAI, "gemini": AIProvider.GOOGLE}
# Models in OpenAI's list that don't answer questions
OTHER_MODELS = ("embed", "audio", "image", "speech", "tts", "transcri", "moderation", "realtime", "search")

ERRORS = {
    "off": (404, "AI help is off in this workspace."),
    "feature_off": (403, "An admin has turned this kind of help off."),
    "left_out": (403, "This project is left out of AI help, so nothing from it is sent."),
    "left_out_client": (403, "This client is left out of AI help, so nothing about them is sent."),
    "too_fast": (429, "That was a lot of questions at once. Wait a minute, and try again."),
    "limit_reached": (403, "This month's AI budget is used up. An admin can raise it in Settings > AI."),
    "empty": (400, "There's no text to work on yet. Write something first."),
    "only_kept": (400, "Checklists, tables, images, code and bank details can't be changed here. Add some text first."),
    "not_shared": (400, "This work item isn't shared with a client."),
    "nothing_to_write": (400, "There's nothing to write about yet. Finish or plan some work first."),
    "too_long": (400, "That's too long to do at once. Pick a shorter part and try again."),
    "bad_key": (503, "{provider} didn't accept the key. An admin can check it in Settings > AI."),
    "no_key": (503, "There's no key that works. An admin can add one in Settings > AI."),
    "no_model": (503, "This key can't use the chosen model. An admin can pick another one in Settings > AI."),
    "no_credit": (503, "The account at {provider} has no credit left. An admin can add some there."),
    "busy": (503, "{provider} is busy right now. Please try again in a minute."),
    "unreachable": (503, "We couldn't reach {provider}. Please try again."),
    "too_slow": (503, "{provider} took too long to answer. Try again, or use a shorter text."),
    "refused": (422, "{provider} didn't want to answer this one. Try a different text."),
    "unusable": (503, "The answer wasn't usable. Please try again."),
}


class AIError(Exception):
    """Something a person can read and act on. ``usage`` holds the tokens of an answer that was billed anyway.

    The web app translates by ``code``. The English text is for everyone else who uses the API.
    """

    def __init__(self, code, *, provider="", usage=(0, 0)):
        self.code = code
        self.status, text = ERRORS[code]
        self.usage = usage
        name = AIProvider(provider).label if provider else "The provider"
        self.payload = {"error": text.format(provider=name), "code": code, **({"provider": name} if provider else {})}
        super().__init__(code)


@dataclass(frozen=True)
class Answer:
    data: dict
    input_tokens: int
    output_tokens: int


def shape(**properties):
    """The JSON an answer has to follow. Something that's missing comes back as an empty text."""
    return {
        "type": "object",
        "properties": properties,
        "required": list(properties),
        "additionalProperties": False,
    }


def server_key():
    """The provider and key of this server, if whoever runs it added one."""
    key, name = get_configuration_value(
        [
            {"key": "LLM_API_KEY", "default": os.environ.get("LLM_API_KEY")},
            {"key": "LLM_PROVIDER", "default": os.environ.get("LLM_PROVIDER", "openai")},
        ]
    )
    provider = SERVER_PROVIDERS.get((name or "").lower())
    return (provider.value, key) if key and provider else None


def list_models(provider, key):
    """The models this key can use to answer questions, the newest first if the provider says."""
    _need(key, provider)
    with _readable_errors(provider):
        return _LIST_MODELS[provider](key)


def ask(provider, key, model, *, system, data, schema, seconds):
    _need(key, provider)
    question = json.dumps(data, ensure_ascii=False, default=str)
    tokens_sent = len(f"{system}{question}{schema}".encode()) // BYTES_A_TOKEN
    with _readable_errors(provider, (tokens_sent, min(seconds * TOKENS_A_SECOND, MAX_ANSWER_TOKENS))):
        text, problem, usage = _ASK[provider](key, model, system, question, schema, seconds)
    if problem:
        raise AIError(problem, provider=provider, usage=usage)
    try:
        answer = json.loads(text)
    except (TypeError, ValueError):
        answer = None
    if not isinstance(answer, dict):
        raise AIError("unusable", provider=provider, usage=usage)
    return Answer(answer, *usage)


def _need(key, provider):
    # Without a key, a package would look for a sign-in on this server
    if not key:
        raise AIError("bad_key", provider=provider)


# Each _ask_* returns the text, the code of what went wrong with it, and the tokens in and out.
# No package tries again by itself: a question that was too slow may be billed, and nobody would know of the second.


def _claude(key, seconds):
    from anthropic import Anthropic

    return Anthropic(api_key=key, timeout=seconds, max_retries=0)


def _ask_claude(key, model, system, question, schema, seconds):
    message = _claude(key, seconds).messages.create(
        model=model,
        max_tokens=MAX_ANSWER_TOKENS,
        system=system,
        messages=[{"role": "user", "content": question}],
        output_config={"format": {"type": "json_schema", "schema": schema}},
    )
    used = message.usage
    tokens_in = used.input_tokens + (used.cache_creation_input_tokens or 0) + (used.cache_read_input_tokens or 0)
    problem = {
        "end_turn": "",
        "refusal": "refused",
        "max_tokens": "too_long",
        "model_context_window_exceeded": "too_long",
    }.get(message.stop_reason, "unusable")
    texts = [block.text for block in message.content if block.type == "text"]
    return texts[-1] if texts else "", problem, (tokens_in, used.output_tokens)


def _claude_models(key):
    models = [
        model
        for model in _claude(key, MODELS_TIMEOUT).models.list()
        if model.lifecycle == "active" and model.capabilities and model.capabilities.structured_outputs.supported
    ]
    models.sort(key=lambda model: model.created_at, reverse=True)
    return [{"id": model.id, "name": model.display_name} for model in models]


def _openai(key, seconds):
    from openai import OpenAI

    return OpenAI(api_key=key, timeout=seconds, max_retries=0)


def _ask_openai(key, model, system, question, schema, seconds):
    completion = _openai(key, seconds).chat.completions.create(
        model=model,
        max_completion_tokens=MAX_ANSWER_TOKENS,
        messages=[{"role": "system", "content": system}, {"role": "user", "content": question}],
        response_format={"type": "json_schema", "json_schema": {"name": "answer", "strict": True, "schema": schema}},
    )
    used = completion.usage
    choice = completion.choices[0]
    problem = {"stop": "", "content_filter": "refused", "length": "too_long"}.get(choice.finish_reason, "unusable")
    if choice.message.refusal:
        problem = "refused"
    return choice.message.content, problem, (used.prompt_tokens, used.completion_tokens) if used else (0, 0)


def _openai_models(key):
    models = [
        model
        for model in _openai(key, MODELS_TIMEOUT).models.list()
        if not any(word in model.id for word in OTHER_MODELS)
    ]
    models.sort(key=lambda model: model.created, reverse=True)
    return [{"id": model.id, "name": model.id} for model in models]


def _google(key, seconds):
    from google import genai
    from google.genai import types

    options = types.HttpOptions(timeout=int(seconds * 1000), retry_options=types.HttpRetryOptions(attempts=1))
    return genai.Client(api_key=key, enterprise=False, http_options=options)


def _ask_google(key, model, system, question, schema, seconds):
    from google.genai import types

    # The package closes a client nobody holds on to, so it needs a name
    client = _google(key, seconds)
    response = client.models.generate_content(
        model=model,
        contents=question,
        config=types.GenerateContentConfig(
            system_instruction=system,
            max_output_tokens=MAX_ANSWER_TOKENS,
            response_mime_type="application/json",
            response_json_schema=schema,
        ),
    )
    used = response.usage_metadata
    usage = (
        (used.prompt_token_count or 0, (used.candidates_token_count or 0) + (used.thoughts_token_count or 0))
        if used
        else (0, 0)
    )
    if not response.candidates:
        return "", "refused", usage
    candidate = response.candidates[0]
    reasons = types.FinishReason
    refusals = (reasons.SAFETY, reasons.RECITATION, reasons.BLOCKLIST, reasons.PROHIBITED_CONTENT, reasons.SPII)
    problem = {reasons.STOP: "", reasons.MAX_TOKENS: "too_long", **dict.fromkeys(refusals, "refused")}
    parts = (candidate.content.parts if candidate.content else None) or []
    text = "".join(part.text for part in parts if part.text and not part.thought)
    return text, problem.get(candidate.finish_reason, "unusable"), usage


def _google_models(key):
    client = _google(key, MODELS_TIMEOUT)
    return [
        {"id": model.name.removeprefix("models/"), "name": model.display_name or model.name.removeprefix("models/")}
        for model in client.models.list()
        if "generateContent" in (model.supported_actions or [])
    ]


_ASK = {AIProvider.CLAUDE: _ask_claude, AIProvider.OPENAI: _ask_openai, AIProvider.GOOGLE: _ask_google}
_LIST_MODELS = {AIProvider.CLAUDE: _claude_models, AIProvider.OPENAI: _openai_models, AIProvider.GOOGLE: _google_models}


@contextmanager
def _readable_errors(provider, usage_when_slow=(0, 0)):
    """Turn a package's error into an ``AIError``, without its message."""
    usage = (0, 0)
    try:
        yield
    except Exception as error:
        status = getattr(error, "status_code", None) or getattr(error, "code", None)
        if isinstance(status, int):
            code = _code_of(status, _details_of(error))
        elif _is_too_slow(error):
            code, usage = "too_slow", usage_when_slow
        elif _is_from_package(error):
            code = "unreachable"
        else:
            raise
        logger.warning("AI provider error", extra={"provider": str(provider), "kind": type(error).__name__})
        raise AIError(code, provider=provider, usage=usage) from None


def _is_too_slow(error):
    """Whether the question arrived, and only the answer took too long."""
    kinds = {cls.__name__ for cause in (error, error.__cause__) if cause for cls in type(cause).__mro__}
    return bool(kinds & {"TimeoutException", "APITimeoutError"}) and not kinds & {"ConnectTimeout", "PoolTimeout"}


def _is_from_package(error):
    names = {cls.__module__.partition(".")[0] for cls in type(error).__mro__}
    return isinstance(error, httpx.HTTPError) or bool(names & {"anthropic", "openai", "httpx2"})


def _details_of(error):
    """The machine-readable codes in a provider's error."""
    codes = {getattr(error, "code", None), getattr(error, "error_code", None)}
    details = getattr(error, "details", None)
    body = details.get("error", details) if isinstance(details, dict) else {}
    for row in body.get("details") or [] if isinstance(body, dict) else []:
        if isinstance(row, dict):
            codes.add(row.get("reason"))
    return {code for code in codes if isinstance(code, str)}


def _code_of(status, details):
    if status == 402 or any("quota" in code or "spend_limit" in code or "billing" in code for code in details):
        return "no_credit"
    if status == 401 or "API_KEY_INVALID" in details:
        return "bad_key"
    if status == 413 or "context_length_exceeded" in details:
        return "too_long"
    if status == 429 or status >= 500:
        return "busy"
    # What we send is always the same, so a refused request is about the model
    return "no_model"
