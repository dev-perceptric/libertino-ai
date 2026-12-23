/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { useWizardRun, Wizard, WizardChoices, WizardInput, WizardTextArea } from ".";
import type { TWizardError, TWizardStep } from ".";

type Props = {
  onSubmit?: () => Promise<TWizardError | undefined>;
  onClose?: () => void;
  lastStep?: Partial<TWizardStep>;
};

/** Name, then a kind that adds a question when it's "other", then a note that can stay empty. */
function Steps({
  onSubmit = async () => undefined,
  onClose = vi.fn(),
  lastStep,
  onRestart,
}: Props & { onRestart: () => void }) {
  const [isOpen, setIsOpen] = useState(true);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<string | undefined>();
  const [note, setNote] = useState("");

  const steps: TWizardStep[] = [
    {
      id: "name",
      title: "What's the name?",
      description: "Everyone sees it.",
      validate: () => (name.trim() ? undefined : "Please enter a name."),
      content: <WizardInput value={name} onChange={setName} />,
    },
    {
      id: "kind",
      title: "Which kind?",
      validate: () => (kind ? undefined : "Please pick one."),
      content: (
        <WizardChoices
          options={[
            { value: "usual", label: "The usual" },
            { value: "other", label: "Something else" },
          ]}
          value={kind}
          onChange={setKind}
        />
      ),
    },
  ];
  if (kind === "other")
    steps.push({ id: "detail", title: "What else?", content: <button type="button">Detail</button> });
  steps.push({
    id: "note",
    title: "Anything to add?",
    canSkip: !note,
    content: <WizardTextArea value={note} onChange={setNote} />,
    ...lastStep,
  });

  return (
    <Wizard
      isOpen={isOpen}
      title="Add a thing"
      steps={steps}
      submitLabel="Send it"
      onSubmit={onSubmit}
      onClose={() => {
        onClose();
        setIsOpen(false);
      }}
      hasChanges={Boolean(name)}
      done={{
        title: "All sent",
        primaryAction: { label: "Open it", onClick: () => setIsOpen(false) },
        secondaryAction: { label: "One more", onClick: onRestart },
      }}
    />
  );
}

function Example(props: Props) {
  const { run, restart } = useWizardRun();
  return <Steps key={run} {...props} onRestart={restart} />;
}

/** One question, then a job that shows how far it is. */
function Building({ job, onClose = vi.fn() }: { job: Promise<TWizardError | undefined>; onClose?: () => void }) {
  const [name, setName] = useState("");
  const [isBuilding, setIsBuilding] = useState(false);

  return (
    <Wizard
      isOpen
      title="Add a thing"
      steps={[{ id: "name", title: "What's the name?", content: <WizardInput value={name} onChange={setName} /> }]}
      submitLabel="Set it up"
      onSubmit={async () => {
        setIsBuilding(true);
        const error = await job;
        setIsBuilding(false);
        return error;
      }}
      onClose={onClose}
      hasChanges={Boolean(name)}
      wait={isBuilding ? <h2>Setting up {name}</h2> : undefined}
      done={{ title: "All sent", primaryAction: { label: "Open it" } }}
    />
  );
}

/** Two questions, where the first answer is saved on its own. */
function Saving({ save }: { save: () => Promise<string | undefined> }) {
  const [name, setName] = useState("");

  return (
    <Wizard
      isOpen
      title="Add a thing"
      steps={[
        {
          id: "name",
          title: "What's the name?",
          onContinue: save,
          content: <WizardInput value={name} onChange={setName} />,
        },
        { id: "note", title: "Anything to add?", content: <button type="button">Note</button> },
      ]}
      submitLabel="Finish"
      onSubmit={async () => undefined}
      onClose={vi.fn()}
      hasChanges={false}
      done={{ title: "All sent", primaryAction: { label: "Open it" } }}
    />
  );
}

const question = (name: string) => screen.findByRole("heading", { name });
const field = (name: string) => screen.findByRole("textbox", { name });

const goToNote = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.type(await field("What's the name?"), "Oak{Enter}");
  await user.click(await screen.findByRole("button", { name: /The usual/ }));
  return field("Anything to add?");
};

/** A list that's long enough to search. */
function Searchable({ onPick }: { onPick: (value: string) => void }) {
  return (
    <Wizard
      isOpen
      title="Add a thing"
      steps={[
        {
          id: "kind",
          title: "Which kind?",
          content: (
            <>
              <input type="search" aria-label="Search" data-wizard-focus="" />
              <WizardChoices
                hasLetters={false}
                options={[
                  { value: "usual", label: "The usual" },
                  { value: "other", label: "Something else" },
                ]}
                value="other"
                onChange={onPick}
              />
            </>
          ),
        },
      ]}
      submitLabel="Send it"
      onSubmit={async () => undefined}
      onClose={vi.fn()}
      hasChanges={false}
      done={{ title: "All sent", primaryAction: { label: "Open it" } }}
    />
  );
}

describe("Wizard", () => {
  it("leaves letters to a search above the answers", async () => {
    const user = userEvent.setup();
    const onPick = vi.fn();
    render(<Searchable onPick={onPick} />);
    const search = await screen.findByRole("searchbox", { name: "Search" });
    await waitFor(() => expect(document.activeElement).toBe(search));
    await user.keyboard("ab");
    expect((search as HTMLInputElement).value).toBe("ab");
    // Nothing promises a shortcut, and there is none
    expect(screen.getByRole("button", { name: "The usual" }).textContent).toBe("The usual");
    screen.getByRole("button", { name: "The usual" }).focus();
    await user.keyboard("b");
    expect(onPick).not.toHaveBeenCalled();
    await user.keyboard("{ArrowDown}{Enter}");
    expect(onPick).toHaveBeenCalledWith("other");
  });

  it("asks one question at a time and starts in its field", async () => {
    render(<Example />);
    const input = await field("What's the name?");
    await waitFor(() => expect(document.activeElement).toBe(input));
    expect(screen.getByRole("dialog", { name: "Add a thing" })).toBeDefined();
    expect(screen.queryByRole("heading", { name: "Which kind?" })).toBeNull();
    expect(document.getElementById(input.getAttribute("aria-describedby") ?? "")?.textContent).toBe(
      "Everyone sees it."
    );
  });

  it("stays on a question until its answer is right, and says what's missing", async () => {
    const user = userEvent.setup();
    render(<Example />);
    const input = await field("What's the name?");
    await user.type(input, "{Enter}");
    expect((await screen.findByRole("alert")).textContent).toBe("Please enter a name.");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    await user.type(input, "Oak");
    expect(screen.queryByRole("alert")).toBeNull();
    await user.type(input, "{Enter}");
    expect(await question("Which kind?")).toBeDefined();
  });

  it("moves on by itself after a pick, through a question the pick just added", async () => {
    const user = userEvent.setup();
    render(<Example />);
    await user.type(await field("What's the name?"), "Oak{Enter}");
    await question("Which kind?");
    await waitFor(() => expect(document.activeElement?.textContent).toContain("The usual"));
    await user.keyboard("b");
    expect(await question("What else?")).toBeDefined();
  });

  it("goes back and keeps the answers", async () => {
    const user = userEvent.setup();
    render(<Example />);
    await user.type(await field("What's the name?"), "Oak{Enter}");
    await question("Which kind?");
    await user.click(await screen.findByRole("button", { name: "Previous question" }));
    expect(((await field("What's the name?")) as HTMLInputElement).value).toBe("Oak");
  });

  it("doesn't send by itself when the last question is a choice", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn(async () => undefined);
    render(
      <Example
        onSubmit={onSubmit}
        lastStep={{
          content: <WizardChoices options={[{ value: "a", label: "Only one" }]} value="a" onChange={vi.fn()} />,
        }}
      />
    );
    await user.type(await field("What's the name?"), "Oak{Enter}");
    await user.click(await screen.findByRole("button", { name: /The usual/ }));
    await question("Anything to add?");
    await user.click(await screen.findByRole("button", { name: /Only one/ }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 500)));
    expect(onSubmit).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Send it" }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("keeps Enter for new lines in a long answer and sends with Ctrl+Enter, once", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn(async () => undefined);
    render(<Example onSubmit={onSubmit} />);
    const note = (await goToNote(user)) as HTMLTextAreaElement;
    await user.type(note, "One{Enter}Two");
    expect(note.value).toBe("One\nTwo");
    expect(onSubmit).not.toHaveBeenCalled();
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(await question("All sent")).toBeDefined();
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("goes back to the question the server didn't accept", async () => {
    const user = userEvent.setup();
    render(<Example onSubmit={async () => ({ stepId: "name", message: "That name is taken." })} />);
    await goToNote(user);
    await user.click(screen.getByRole("button", { name: "Send it" }));
    const input = await field("What's the name?");
    expect((await screen.findByRole("alert")).textContent).toBe("That name is taken.");
    await user.type(input, "s");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows other errors where they happened and lets people try again", async () => {
    const user = userEvent.setup();
    const onSubmit = vi
      .fn<() => Promise<TWizardError | undefined>>()
      .mockResolvedValueOnce({ message: "No connection." })
      .mockResolvedValueOnce(undefined);
    render(<Example onSubmit={onSubmit} />);
    await goToNote(user);
    await user.click(screen.getByRole("button", { name: "Send it" }));
    expect((await screen.findByRole("alert")).textContent).toBe("No connection.");
    await user.click(screen.getByRole("button", { name: "Send it" }));
    expect(await question("All sent")).toBeDefined();
  });

  it("waits while something is still running", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn(async () => undefined);
    render(<Example onSubmit={onSubmit} lastStep={{ isBusy: true }} />);
    const note = await goToNote(user);
    await user.click(note);
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("asks before throwing answers away", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<Example onClose={onClose} />);
    await user.type(await field("What's the name?"), "Oak");
    await user.keyboard("{Escape}");
    expect(await screen.findByRole("alertdialog")).toBeDefined();
    expect(onClose).not.toHaveBeenCalled();
    await user.click(await screen.findByRole("button", { name: "Leave" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes right away while nothing is filled in", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<Example onClose={onClose} />);
    await field("What's the name?");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("starts over with empty answers", async () => {
    const user = userEvent.setup();
    render(<Example />);
    await goToNote(user);
    await user.click(screen.getByRole("button", { name: "Send it" }));
    await user.click(await screen.findByRole("button", { name: "One more" }));
    expect(((await field("What's the name?")) as HTMLInputElement).value).toBe("");
  });

  it("shows how a long job is going, and closes without asking meanwhile", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<Building onClose={onClose} job={new Promise(() => {})} />);
    await user.type(await field("What's the name?"), "Oak");
    await user.click(screen.getByRole("button", { name: "Set it up" }));
    const heading = await question("Setting up Oak");
    await waitFor(() => expect(document.activeElement?.contains(heading)).toBe(true));
    expect(screen.queryByRole("button", { name: "Set it up" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Previous question" })).toBeNull();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("saves an answer before the next question, and stays when that fails", async () => {
    const user = userEvent.setup();
    const save = vi
      .fn<() => Promise<string | undefined>>()
      .mockResolvedValueOnce("That name is taken.")
      .mockResolvedValueOnce(undefined);
    render(<Saving save={save} />);
    await user.type(await field("What's the name?"), "Oak{Enter}");
    expect((await screen.findByRole("alert")).textContent).toBe("That name is taken.");
    expect(screen.queryByRole("heading", { name: "Anything to add?" })).toBeNull();
    await user.type(await field("What's the name?"), "s{Enter}");
    expect(await question("Anything to add?")).toBeDefined();
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("brings the answers back when a long job fails", async () => {
    const user = userEvent.setup();
    render(<Building job={Promise.resolve({ message: "It broke." })} />);
    await user.type(await field("What's the name?"), "Oak");
    await user.click(screen.getByRole("button", { name: "Set it up" }));
    expect((await screen.findByRole("alert")).textContent).toBe("It broke.");
    expect(((await field("What's the name?")) as HTMLInputElement).value).toBe("Oak");
  });
});
