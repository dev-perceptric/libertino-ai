/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { Button } from "@makeplane/propel/components/button";
import { useTranslation } from "@plane/i18n";
// components
import { SettingsBox } from "@/components/billing-settings/section";

/** What paying online is, and the button that starts it. */
export function ConnectCard(props: { hasOwnKeys: boolean; isOpening: boolean; onConnect: () => void }) {
  const { hasOwnKeys, isOpening, onConnect } = props;
  // hooks
  const { t } = useTranslation();

  return (
    <SettingsBox title={t("payments.account.offer_title")} description={t("payments.account.offer")}>
      <div>
        <Button
          variant="primary"
          size="lg"
          stretch="auto"
          label={t("payments.account.connect")}
          loading={isOpening}
          onClick={onConnect}
        />
      </div>
      {/* With their own keys there's no signing in, so nothing to say about it */}
      {!hasOwnKeys && (
        <p className="text-body-xs-regular text-secondary">{t("payments.account.have_account")}</p>
      )}
    </SettingsBox>
  );
}
