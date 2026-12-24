# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from .analytic import urlpatterns as analytic_urls
from .api import urlpatterns as api_urls
from .asset import urlpatterns as asset_urls
from .billing import urlpatterns as billing_urls
from .budget import urlpatterns as budget_urls
from .automations import urlpatterns as automation_urls
from .cycle import urlpatterns as cycle_urls
from .contact import urlpatterns as contact_urls
from .deal import urlpatterns as deal_urls
from .proposal import urlpatterns as proposal_urls
from .team_note import urlpatterns as team_note_urls
from .dashboard import urlpatterns as dashboard_urls
from .estimate import urlpatterns as estimate_urls
from .external import urlpatterns as external_urls
from .intake import urlpatterns as intake_urls
from .issue import urlpatterns as issue_urls
from .module import urlpatterns as module_urls
from .notification import urlpatterns as notification_urls
from .page import urlpatterns as page_urls
from .portal import urlpatterns as portal_urls
from .project_overview import urlpatterns as project_overview_urls
from .time_tracking import urlpatterns as time_tracking_urls
from .time_weeks import urlpatterns as time_weeks_urls
from .project import urlpatterns as project_urls
from .search import urlpatterns as search_urls
from .state import urlpatterns as state_urls
from .stripe import urlpatterns as stripe_urls
from .user import urlpatterns as user_urls
from .views import urlpatterns as view_urls
from .webhook import urlpatterns as webhook_urls
from .workspace import urlpatterns as workspace_urls
from .timezone import urlpatterns as timezone_urls
from .exporter import urlpatterns as exporter_urls
from .module_switches import urlpatterns as module_switches_urls
from .record_activity import urlpatterns as record_activity_urls
from .notification_switches import urlpatterns as notification_switches_urls
from .number_series import urlpatterns as number_series_urls
from .approvals import urlpatterns as approvals_urls
from .working_hours import urlpatterns as working_hours_urls
from .document import urlpatterns as document_urls
from .project_templates import urlpatterns as project_template_urls
from .repeating_work import urlpatterns as repeating_work_urls
from .milestones import urlpatterns as milestone_urls
from .shared_pages import urlpatterns as shared_page_urls
from .project_closing import urlpatterns as project_closing_urls
from .bulk_changes import urlpatterns as bulk_changes_urls
from .reports import urlpatterns as report_urls
from .ai import urlpatterns as ai_urls
from .planning import urlpatterns as planning_urls
from .time_off import urlpatterns as time_off_urls
from .person_cost import urlpatterns as person_cost_urls
from .expense import urlpatterns as expense_urls
from .planned_hours import urlpatterns as planned_hours_urls
from .client_reports import urlpatterns as client_report_urls
from .left_to_plan import urlpatterns as left_to_plan_urls
from .report_questions import urlpatterns as report_question_urls
from .deleted import urlpatterns as deleted_urls

urlpatterns = [
    *analytic_urls,
    *asset_urls,
    *billing_urls,
    *budget_urls,
    *automation_urls,
    *cycle_urls,
    *contact_urls,
    *deal_urls,
    *proposal_urls,
    *team_note_urls,
    *dashboard_urls,
    *estimate_urls,
    *external_urls,
    *intake_urls,
    *issue_urls,
    *module_urls,
    *notification_urls,
    *page_urls,
    *portal_urls,
    *project_overview_urls,
    *time_tracking_urls,
    *time_weeks_urls,
    *project_urls,
    *search_urls,
    *state_urls,
    *stripe_urls,
    *user_urls,
    *view_urls,
    *workspace_urls,
    *api_urls,
    *webhook_urls,
    *timezone_urls,
    *exporter_urls,
    *module_switches_urls,
    *record_activity_urls,
    *notification_switches_urls,
    *number_series_urls,
    *approvals_urls,
    *working_hours_urls,
    *document_urls,
    *project_template_urls,
    *repeating_work_urls,
    *milestone_urls,
    *shared_page_urls,
    *project_closing_urls,
    *bulk_changes_urls,
    *report_urls,
    *ai_urls,
    *planning_urls,
    *time_off_urls,
    *person_cost_urls,
    *expense_urls,
    *planned_hours_urls,
    *left_to_plan_urls,
    *report_question_urls,
    *client_report_urls,
    *deleted_urls,
]
