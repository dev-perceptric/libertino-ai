/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useSyncExternalStore } from "react";

type TOpened<TValue> = {
  value: TValue | undefined;
  isOpen: boolean;
  /** Goes up with every opening. As a key it gives fresh answers. */
  run: number;
};

type TOpener<TValue> = {
  open: (value: TValue) => void;
  close: () => void;
  useOpened: () => TOpened<TValue>;
};

/**
 * One dialog that many menus open, mounted in a single place. A menu can go away with its row, the dialog stays.
 * The value is kept while it closes, so nothing goes blank on the way out.
 */
export const createOpener = <TValue>(): TOpener<TValue> => {
  let state: TOpened<TValue> = { value: undefined, isOpen: false, run: 0 };
  const listeners = new Set<() => void>();
  const getState = (): TOpened<TValue> => state;
  const setState = (next: TOpened<TValue>): void => {
    state = next;
    listeners.forEach((listener) => listener());
  };
  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };

  return {
    open: (value) => setState({ value, isOpen: true, run: state.run + 1 }),
    close: () => setState({ ...state, isOpen: false }),
    useOpened: () => useSyncExternalStore(subscribe, getState, getState),
  };
};
