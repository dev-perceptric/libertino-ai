/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { CSSProperties, FormEvent, KeyboardEvent, ReactNode } from "react";
import { Dialog } from "@base-ui/react/dialog";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import type { ButtonProps } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { ArrowNarrowRightOutline, ChevronDownOutline, ChevronUpOutline, CloseOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import { cn } from "@plane/utils";
// local imports
import { ConfirmDialog } from "../dialog";
import { WizardStepContext } from "./context";

/** How long a question takes to leave. Shorter than the way in, because eyes are already moving on. */
const LEAVE_MS = 160;
/** How long a picked answer shows before the next question. */
const PICK_MS = 280;

const ENTER_DELAYS = ["", "delay-[60ms]", "delay-[120ms]", "delay-[180ms]"];

export type TWizardStep = {
  id: string;
  /** The question. It also names the field that answers it. */
  title: string;
  description?: ReactNode;
  content: ReactNode;
  /** What's wrong with the answer, if anything. Runs before moving on. */
  validate?: () => string | undefined;
  /** Saves this answer before the next question comes. Resolves with an error to stay here. Not for the last question. */
  onContinue?: () => Promise<string | undefined>;
  /** The question is optional and has no answer yet, so the button says "Skip". */
  canSkip?: boolean;
  /** Something is still running, such as an upload, so moving on has to wait. */
  isBusy?: boolean;
  /** The keys that move on, shown next to the button. Long answers keep Enter for new lines. */
  shortcut?: "enter" | "mod-enter";
  /** Another way out of this question, next to the button. */
  aside?: ReactNode;
};

/** What went wrong, and the question it belongs to. Without a `stepId` it shows on the last one. */
export type TWizardError = { message: string; stepId?: string };

type TWizardAction = Pick<ButtonProps, "onClick" | "render" | "nativeButton"> & { label: string };

type Props = {
  isOpen: boolean;
  /** What this wizard is for. Shown at the top, and read out when it opens. */
  title: string;
  steps: TWizardStep[];
  /** The question to open with, for people who were halfway. The first one without it. */
  startAt?: string;
  submitLabel: string;
  /** Finish. Resolves with an error to show, or with nothing when all went well. */
  onSubmit: () => Promise<TWizardError | undefined>;
  onClose: () => void;
  /** Called once the wizard is off the screen, which is the moment to clear its answers. */
  onClosed?: () => void;
  /** Ask before closing, because answers would be lost. */
  hasChanges: boolean;
  /**
   * Shown in place of the questions while the answers are being worked on, for jobs that take a while. `onSubmit`
   * then resolves once the job ends. People can close the wizard meanwhile without being asked.
   */
  wait?: ReactNode;
  /** The last screen, once everything is done. */
  done: { title: string; description?: ReactNode; primaryAction: TWizardAction; secondaryAction?: TWizardAction };
};

const prefersReducedMotion = () =>
  typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const isApple = () => typeof navigator !== "undefined" && /mac|iphone|ipad/i.test(navigator.userAgent);

const focusStep = (container: HTMLElement | null) => {
  const field =
    container?.querySelector<HTMLElement>("[data-wizard-focus]") ??
    container?.querySelector<HTMLElement>("input:not([type=file]), textarea, button");
  field?.focus({ preventScroll: true });
};

/** The drawn tick on the last screen. */
function DoneMark() {
  return (
    <span className="flex size-16 items-center justify-center rounded-full bg-accent-primary text-on-color transition-[opacity,scale] duration-300 ease-[cubic-bezier(0.2,0,0,1)] motion-reduce:transition-none starting:scale-50 starting:opacity-0">
      <svg viewBox="0 0 24 24" fill="none" aria-hidden className="size-8">
        <path
          d="M5 12.5l4.5 4.5L19 7.5"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          pathLength={1}
          className="transition-[stroke-dashoffset] delay-200 duration-[450ms] ease-out [stroke-dasharray:1] [stroke-dashoffset:0] motion-reduce:transition-none starting:[stroke-dashoffset:1]"
        />
      </svg>
    </span>
  );
}

function WizardContent(
  props: Omit<Props, "isOpen" | "onClose" | "onClosed"> & { isDone: boolean; onDone: () => void; onLeave: () => void }
) {
  const { title, steps, startAt, submitLabel, onSubmit, wait, done, isDone, onDone, onLeave } = props;
  // refs
  const stepRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  // states
  const [index, setIndex] = useState(() =>
    Math.max(
      0,
      steps.findIndex(({ id: stepId }) => stepId === startAt)
    )
  );
  const [direction, setDirection] = useState<1 | -1>(1);
  const [isLeaving, setIsLeaving] = useState(false);
  const [isChecked, setIsChecked] = useState(false);
  const [submitError, setSubmitError] = useState<TWizardError | undefined>();
  const [isSubmitting, setIsSubmitting] = useState(false);
  // plane hooks
  const { t } = useTranslation();
  const id = useId();
  // derived values
  const step = steps[Math.min(index, steps.length - 1)];
  const isLast = index >= steps.length - 1;
  const hasSubmitError = submitError && (submitError.stepId ? submitError.stepId === step.id : isLast);
  const error = (hasSubmitError ? submitError.message : undefined) ?? (isChecked ? step.validate?.() : undefined);
  const progress = isDone ? 100 : Math.round((index / steps.length) * 100);
  const isBlocked = isLeaving || isSubmitting || Boolean(step.isBusy);
  const isWaiting = Boolean(wait) && !isDone;

  const moveTo = (target: number) => {
    clearTimeout(timerRef.current);
    setDirection(target > index ? 1 : -1);
    setIsLeaving(true);
    timerRef.current = setTimeout(
      () => {
        setIndex(target);
        setIsChecked(false);
        setIsLeaving(false);
      },
      prefersReducedMotion() ? 0 : LEAVE_MS
    );
  };

  const submit = async () => {
    setIsSubmitting(true);
    const newError = await onSubmit();
    setIsSubmitting(false);
    if (!newError) {
      onDone();
      return;
    }
    setSubmitError(newError);
    const target = steps.findIndex((row) => row.id === newError.stepId);
    if (target >= 0 && target !== index) moveTo(target);
  };

  const saveAndMove = async (save: () => Promise<string | undefined>) => {
    setIsSubmitting(true);
    const message = await save();
    setIsSubmitting(false);
    if (!message) {
      // An answer can add or remove later questions, not the ones before it
      moveTo(index + 1);
      return;
    }
    setSubmitError({ stepId: step.id, message });
    focusStep(stepRef.current);
  };

  const next = () => {
    if (isBlocked) return;
    if (step.validate?.()) {
      setIsChecked(true);
      focusStep(stepRef.current);
      return;
    }
    setSubmitError(undefined);
    if (isLast) void submit();
    else if (step.onContinue) void saveAndMove(step.onContinue);
    else moveTo(index + 1);
  };

  // A picked answer can add or remove later questions, so moving on reads them after they've updated
  const latestRef = useRef({ next, isLast });
  useEffect(() => {
    latestRef.current = { next, isLast };
  });

  const { titleId, descriptionId, errorId } = {
    titleId: `${id}-title`,
    descriptionId: step.description ? `${id}-description` : undefined,
    errorId: error ? `${id}-error` : undefined,
  };
  const context = useMemo(
    () => ({
      titleId,
      descriptionId,
      errorId,
      advance: () => {
        setSubmitError(undefined);
        clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => {
          if (!latestRef.current.isLast) latestRef.current.next();
        }, PICK_MS);
      },
    }),
    [titleId, descriptionId, errorId]
  );

  useEffect(() => () => clearTimeout(timerRef.current), []);

  useEffect(() => {
    focusStep(stepRef.current);
  }, [step.id, isDone, isWaiting]);

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey) || isDone) return;
    e.preventDefault();
    next();
  };

  const partClassName = (order: number) =>
    cn(
      "transition-[opacity,translate] motion-reduce:transition-none",
      isLeaving
        ? "translate-y-(--wizard-leave) opacity-0 duration-150 ease-in"
        : cn(
            "translate-y-0 opacity-100 duration-[400ms] ease-[cubic-bezier(0.2,0,0,1)] starting:translate-y-(--wizard-enter) starting:opacity-0",
            ENTER_DELAYS[order]
          )
    );

  return (
    <>
      <div
        role="progressbar"
        aria-label={title}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progress}
        // The job shows how far it is by itself
        aria-hidden={isWaiting || undefined}
        className="h-1 shrink-0 bg-layer-3"
      >
        <div
          className="h-full rounded-e-full bg-accent-primary transition-[width] duration-500 ease-[cubic-bezier(0.2,0,0,1)] motion-reduce:transition-none"
          style={{ width: `${progress}%` }}
        />
      </div>
      <header className="flex shrink-0 items-center justify-between gap-4 px-4 py-3 sm:px-6">
        <Dialog.Title className="truncate text-body-sm-medium text-secondary">{title}</Dialog.Title>
        <IconButton
          variant="ghost"
          size="lg"
          aria-label={t("close")}
          icon={<Icon icon={CloseOutline} />}
          onClick={onLeave}
        />
      </header>
      <div
        className="flex min-h-0 flex-1 flex-col overflow-x-clip overflow-y-auto px-5 py-6 sm:px-10"
        style={
          {
            "--wizard-enter": direction > 0 ? "2.5rem" : "-2.5rem",
            "--wizard-leave": direction > 0 ? "-1.5rem" : "1.5rem",
          } as CSSProperties
        }
      >
        {isDone ? (
          <div
            key="done"
            ref={stepRef}
            role="status"
            className="m-auto flex w-full max-w-[34rem] flex-col items-center gap-6 text-center"
          >
            <DoneMark />
            <div className={cn("flex flex-col gap-2", partClassName(1))}>
              <h2 className="text-h2-semibold text-primary">{done.title}</h2>
              {done.description && <p className="text-body-md-regular text-tertiary">{done.description}</p>}
            </div>
            <div className={cn("flex flex-wrap items-center justify-center gap-2", partClassName(3))}>
              <Button variant="primary" size="lg" stretch="auto" data-wizard-focus="" {...done.primaryAction} />
              {done.secondaryAction && (
                <Button variant="secondary" size="lg" stretch="auto" {...done.secondaryAction} />
              )}
            </div>
          </div>
        ) : isWaiting ? (
          <div
            key="wait"
            ref={stepRef}
            className="m-auto w-full max-w-[34rem] transition-opacity duration-300 motion-reduce:transition-none starting:opacity-0"
          >
            <div data-wizard-focus="" tabIndex={-1} className="outline-none">
              {wait}
            </div>
          </div>
        ) : (
          <form
            key={step.id}
            noValidate
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              // The wizard can open from inside another form, which shouldn't hear this
              e.stopPropagation();
              next();
            }}
            onKeyDown={handleKeyDown}
            onInput={() => setSubmitError(undefined)}
            className="my-auto flex w-full max-w-[42rem] flex-col gap-7 self-center sm:pb-16"
          >
            <div className="flex flex-col gap-2">
              <div className={cn("flex items-baseline gap-3", partClassName(0))}>
                <span aria-hidden className="flex shrink-0 items-center gap-1 text-body-md-medium text-accent-primary">
                  {index + 1}
                  <ArrowNarrowRightOutline className="size-3.5" />
                </span>
                <h2 id={titleId} className="min-w-0 text-h3-semibold break-words text-primary sm:text-h2-semibold">
                  {step.title}
                </h2>
              </div>
              {step.description && (
                <div
                  id={descriptionId}
                  className={cn("text-body-md-regular whitespace-pre-wrap text-tertiary", partClassName(1))}
                >
                  {step.description}
                </div>
              )}
            </div>
            <div className={cn("flex flex-col gap-2", partClassName(2))}>
              <div ref={stepRef}>
                <WizardStepContext.Provider value={context}>{step.content}</WizardStepContext.Provider>
              </div>
              {/* Always there, so the question stays put when an error shows up */}
              <div className="min-h-6">
                {error && (
                  <p
                    id={errorId}
                    role="alert"
                    className="text-body-sm-regular text-danger-primary transition-[opacity,translate] duration-200 motion-reduce:transition-none starting:-translate-y-1 starting:opacity-0"
                  >
                    {error}
                  </p>
                )}
              </div>
            </div>
            <div className={cn("-mt-4 flex flex-wrap items-center gap-3", partClassName(3))}>
              <Button
                type="submit"
                variant="primary"
                size="lg"
                stretch="auto"
                label={isLast ? submitLabel : t(step.canSkip ? "wizard.skip" : "wizard.continue")}
                loading={isSubmitting}
                disabled={step.isBusy}
              />
              {step.shortcut && (
                <span aria-hidden className="text-caption-md-regular text-tertiary pointer-coarse:hidden">
                  {t("wizard.or_press", {
                    keys: step.shortcut === "enter" ? "Enter ↵" : `${isApple() ? "⌘" : "Ctrl"} + Enter ↵`,
                  })}
                </span>
              )}
              {step.aside}
            </div>
          </form>
        )}
      </div>
      {!isDone && !isWaiting && (
        <footer className="flex shrink-0 items-center justify-end gap-3 px-4 py-3 sm:px-6">
          <span className="text-caption-md-regular text-tertiary tabular-nums">
            {t("wizard.step", { current: index + 1, total: steps.length })}
          </span>
          <div className="flex items-center gap-1">
            <IconButton
              variant="secondary"
              size="lg"
              aria-label={t("wizard.previous")}
              icon={<Icon icon={ChevronUpOutline} />}
              disabled={index === 0 || isSubmitting}
              onClick={() => {
                if (!isLeaving) moveTo(index - 1);
              }}
            />
            <IconButton
              variant="secondary"
              size="lg"
              aria-label={t("wizard.next")}
              icon={<Icon icon={ChevronDownOutline} />}
              disabled={isLast || step.isBusy}
              onClick={next}
            />
          </div>
        </footer>
      )}
    </>
  );
}

/** Fresh answers for every run of a wizard. Use `run` as the key of whatever holds them. */
export const useWizardRun = () => {
  const [run, setRun] = useState(0);
  const restart = useCallback(() => setRun((current) => current + 1), []);
  return { run, restart };
};

/**
 * A full-screen guide that asks one question at a time, for jobs people do now and then. Short edits
 * to something that already exists read better as a plain form.
 */
export function Wizard(props: Props) {
  const { isOpen, onClose, onClosed, ...contentProps } = props;
  // states
  const [isDone, setIsDone] = useState(false);
  const [isAskingToLeave, setIsAskingToLeave] = useState(false);
  // plane hooks
  const { t } = useTranslation();

  const handleLeave = () => {
    if (contentProps.hasChanges && !isDone && !contentProps.wait) setIsAskingToLeave(true);
    else onClose();
  };

  return (
    <Dialog.Root
      open={isOpen}
      disablePointerDismissal
      onOpenChange={(open) => {
        if (!open) handleLeave();
      }}
      onOpenChangeComplete={(open) => {
        if (open) return;
        setIsDone(false);
        onClosed?.();
      }}
    >
      <Dialog.Portal>
        <Dialog.Popup
          data-prevent-outside-click
          className="fixed inset-0 z-50 flex h-dvh flex-col bg-surface-1 transition-[opacity,translate] duration-300 ease-[cubic-bezier(0.2,0,0,1)] outline-none data-ending-style:translate-y-3 data-ending-style:opacity-0 data-ending-style:duration-150 data-starting-style:translate-y-6 data-starting-style:opacity-0 motion-reduce:transition-none"
        >
          <WizardContent {...contentProps} isDone={isDone} onDone={() => setIsDone(true)} onLeave={handleLeave} />
          <ConfirmDialog
            isOpen={isAskingToLeave}
            variant="warning"
            title={t("wizard.leave_title")}
            content={t("wizard.leave_description")}
            primaryButtonText={{ loading: t("wizard.leave"), default: t("wizard.leave") }}
            secondaryButtonText={t("wizard.stay")}
            isSubmitting={false}
            handleClose={() => setIsAskingToLeave(false)}
            handleSubmit={() => {
              setIsAskingToLeave(false);
              onClose();
            }}
          />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
