/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@makeplane/propel/components/menu";
import { MailOutline, MoreHorizontalOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TReport, TReportDefinition } from "@plane/types";
// local imports
import { DownloadMenu, FORMATS, useDownloadReport } from "../download-menu";

export type TReportAction = "save" | "share" | "details" | "send" | "copy" | "history" | "delete";

type Props = {
  workspaceSlug: string;
  /** Not there until it's saved */
  report: TReport | undefined;
  name: string;
  definition: TReportDefinition;
  isChanged: boolean;
  isSaving: boolean;
  onAction: (action: TReportAction) => void;
};

/** What you can do with a report. On phones all but the main one are in a menu. */
export function HeaderActions(props: Props) {
  const { workspaceSlug, report, name, definition, isChanged, isSaving, onAction } = props;
  // hooks
  const { t } = useTranslation();
  const file = { workspaceSlug, reportId: report?.id, name, definition };
  const { download } = useDownloadReport(file);
  // derived values
  const canEdit = !report || report.can_edit;
  const needsSaving = !report || isChanged;

  const renderMenuItem = (action: TReportAction, label: string) => (
    <MenuItem label={t(label)} onClick={() => onAction(action)} />
  );

  // Changing what's shared starts from a saved report
  const savedItems = report && (
    <>
      {canEdit && renderMenuItem("details", "reports.save.edit")}
      {canEdit && renderMenuItem("copy", "reports.list.copy")}
      {renderMenuItem("history", "record_activity.title")}
      {canEdit && <MenuSeparator />}
      {canEdit && renderMenuItem("delete", "reports.delete.action")}
    </>
  );

  const renderMore = (children: React.ReactNode) => (
    <Menu>
      <MenuTrigger
        render={
          <IconButton
            variant="ghost"
            size="md"
            aria-label={t("reports.list.more", { name })}
            icon={<Icon icon={MoreHorizontalOutline} />}
          />
        }
      />
      <MenuContent side="bottom" align="end">
        {children}
      </MenuContent>
    </Menu>
  );

  return (
    <>
      <span className="hidden items-center gap-2 md:flex">
        <DownloadMenu {...file} />
        {canEdit && (
          <>
            <Button
              variant="secondary"
              size="md"
              stretch="auto"
              icon={<Icon icon={MailOutline} />}
              label={t("reports.send.action")}
              onClick={() => onAction("send")}
            />
            {report && (
              <Button
                variant="secondary"
                size="md"
                stretch="auto"
                label={t("reports.share.action")}
                onClick={() => onAction("share")}
              />
            )}
          </>
        )}
      </span>
      {!canEdit && (
        <Button
          variant="primary"
          size="md"
          stretch="auto"
          label={t("reports.list.copy")}
          onClick={() => onAction("copy")}
        />
      )}
      {canEdit && needsSaving && (
        <Button
          variant="primary"
          size="md"
          stretch="auto"
          label={t("reports.save.action")}
          loading={isSaving}
          onClick={() => onAction("save")}
        />
      )}
      {savedItems && <span className="hidden md:flex">{renderMore(savedItems)}</span>}
      <span className="flex md:hidden">
        {renderMore(
          <>
            {FORMATS.map((format) => (
              <MenuItem
                key={format}
                label={t("reports.download.as", { format: t(`reports.download.${format}`) })}
                onClick={() => void download(format)}
              />
            ))}
            {canEdit && renderMenuItem("send", "reports.send.action")}
            {canEdit && report && renderMenuItem("share", "reports.share.action")}
            {savedItems}
          </>
        )}
      </span>
    </>
  );
}
