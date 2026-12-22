/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

type Props = {
  isSignUp?: boolean;
};

// The terms and privacy pages aren't published yet. Turn this on in the release that adds them.
const ARE_LEGAL_PAGES_LIVE: boolean = false;

export function TermsAndConditions(props: Props) {
  const { isSignUp = false } = props;

  if (!ARE_LEGAL_PAGES_LIVE) return null;
  return (
    <span className="flex items-center justify-center py-6">
      <p className="text-center text-body-xs-regular whitespace-pre-line text-secondary">
        {isSignUp ? "By creating an account" : "By signing in"}, you agree to our{" \n"}
        <a href="https://libertino.chat/terms" target="_blank" rel="noopener noreferrer">
          <span className="text-body-xs-medium underline hover:cursor-pointer">Terms of Service</span>
        </a>{" "}
        and{" "}
        <a href="https://libertino.chat/privacy" target="_blank" rel="noopener noreferrer">
          <span className="text-body-xs-medium underline hover:cursor-pointer">Privacy Policy</span>
        </a>
        {"."}
      </p>
    </span>
  );
}
