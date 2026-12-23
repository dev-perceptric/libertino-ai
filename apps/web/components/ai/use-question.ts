/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useRef, useState } from "react";
import type { TAIError } from "@plane/types";
// local imports
import { toAIError } from "./helper";

export type TQuestion<TAnswer> =
  | { status: "idle" }
  | { status: "asking" }
  | { status: "failed"; error: TAIError }
  | { status: "answered"; answer: TAnswer };

/**
 * One question to AI at a time. Ask from a click and never from an effect: every question costs money.
 * An answer to an older question, or one that comes after `forget`, is dropped.
 */
export const useQuestion = <TAnswer>() => {
  const [question, setQuestion] = useState<TQuestion<TAnswer>>({ status: "idle" });
  const latest = useRef(0);

  const ask = useCallback(async (request: () => Promise<TAnswer>): Promise<TAnswer | undefined> => {
    latest.current += 1;
    const number = latest.current;
    setQuestion({ status: "asking" });
    try {
      const answer = await request();
      if (number !== latest.current) return undefined;
      setQuestion({ status: "answered", answer });
      return answer;
    } catch (error) {
      if (number === latest.current) setQuestion({ status: "failed", error: toAIError(error) });
      return undefined;
    }
  }, []);

  const forget = useCallback(() => {
    latest.current += 1;
    setQuestion({ status: "idle" });
  }, []);

  return { question, ask, forget };
};
