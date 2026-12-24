# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""A code by email that proves an address is someone's, for one purpose.

It counts like the one for signing in, and it's a code of its own: nobody gets signed in or gets an account by it,
and a code for signing in can't be used here.
"""

# Python imports
import secrets

# Module imports
from plane.authentication.provider.credentials.magic_code import MagicCodeProvider as Rules
from plane.settings.redis import redis_instance

WORKS_FOR_SECONDS = 600


class CodeError(Exception):
    """Why a code isn't given or taken. The text is for whoever typed it."""


class CodeWrong(CodeError):
    def __init__(self):
        super().__init__("That code isn't right. Check the newest email.")


class CodeEnded(CodeError):
    def __init__(self):
        super().__init__("That code has ended. Ask for a new one.")


class TooMany(CodeError):
    def __init__(self):
        super().__init__("That's too many tries. Wait ten minutes and ask for a new code.")


class EmailCode:
    """``purpose`` names one thing the code is good for, such as an answer to one proposal."""

    def __init__(self, purpose: str, email: str, ip: str):
        self.key, self.ip = f"email_code:{purpose}:{email.strip().lower()}", ip
        self.redis = redis_instance()

    def _count(self, name, seconds) -> int:
        """One more. The count ends ``seconds`` after its first."""
        return int(self.redis.eval(Rules._INCREMENT_COUNTER_SCRIPT, 1, f"{self.key}:{name}", seconds))

    def issue(self) -> str:
        """A new code. The one before it ends."""
        # By visitor first, so whoever asks too often can't use up what the owner of the address has
        if self._count(f"issued:{self.ip}", Rules.ISSUE_WINDOW_SECONDS) > Rules.MAX_CODES_PER_WINDOW:
            raise TooMany
        if self._count("issued", Rules.ISSUE_WINDOW_SECONDS) > Rules.MAX_CODES_PER_WINDOW_TOTAL:
            raise TooMany
        code = str(secrets.randbelow(90_000_000) + 10_000_000)
        self.redis.set(self.key, code, ex=WORKS_FOR_SECONDS)
        self.redis.delete(f"{self.key}:tries", f"{self.key}:tries_by_ip")
        return code

    def check(self, code: str) -> None:
        """Use the code up, or say why not. Every try counts before it's compared, also those at the same moment."""
        by_ip = f"{self.key}:tries_by_ip"
        left = max(self.redis.ttl(self.key), 1)
        if not self.redis.exists(self.key):
            raise CodeEnded
        mine = self.redis.hincrby(by_ip, self.ip, 1)
        self.redis.expire(by_ip, left)
        if mine > Rules.MAX_VERIFY_ATTEMPTS:
            raise TooMany
        tries = self._count("tries", left)
        kept = self.redis.get(self.key)
        if kept is None:
            raise CodeEnded
        if tries <= Rules.MAX_VERIFY_ATTEMPTS_TOTAL and secrets.compare_digest(kept, code.encode()):
            # Only one of two at the same moment deletes it
            if not self.redis.delete(self.key):
                raise CodeEnded
            self.redis.delete(f"{self.key}:tries", by_ip, f"{self.key}:issued")
            return
        if tries >= Rules.MAX_VERIFY_ATTEMPTS_TOTAL:
            self.redis.delete(self.key, f"{self.key}:tries", by_ip)
            raise TooMany
        raise CodeWrong
