import time
import pytest
from datetime import date, timedelta
from plane.db.models import *
from plane.tests.contract.app.budget.conftest import HOUR
pytestmark=[pytest.mark.contract,pytest.mark.django_db]
D={"name":"Design","quantity":"40","price":"100"}
def ch(a,b,l,**f):
    return a.call("patch",f"budgets/{b['id']}/lines/{l['id']}/",{"version":l["version"],**f})
def test_limit(admin,web,bakery):
    b=admin.make_budget([D],project_id=str(web.id))
    for l in (200,250):
        r=admin.call("get",f"budgets/{b['id']}/time/?limit={l}"); print("LIMIT",l,r.status_code,r.data)
def test_price(admin,web,item):
    b=admin.make_budget([{"name":"Later","price":None}],project_id=str(web.id))
    e=admin.logged(item); print("NOPRICE",e["worth"],admin.budget(b)["used"])
def test_toggle(admin,web,item):
    b=admin.make_budget([D],project_id=str(web.id)); admin.logged(item)
    l=b["lines"][0]
    r=ch(admin,b,l,billing="not_billed",is_confirmed=True); l=r.data["lines"][0]
    r=ch(admin,b,l,billing="hours"); l=r.data["lines"][0]; print("TOGGLE",r.status_code,l["price"],l["used"],l["total"])
def test_mixed(admin,web,item):
    b=admin.make_budget([{"name":"Fix","quantity":"10","price":"100"},{"name":"Open","price":"100"}],project_id=str(web.id))
    admin.logged(item,minutes=5*HOUR,service_id=b["lines"][0]["id"]); admin.logged(item,minutes=10*HOUR,service_id=b["lines"][1]["id"])
    b=admin.budget(b); print("MIXED",{k:b[k] for k in("total","used","left","planned_minutes","used_minutes","left_minutes","attention")})
def test_hpd(admin,web,item):
    b=admin.make_budget([{"name":"W","unit":"day","quantity":"5","price":"800"}],project_id=str(web.id)); admin.logged(item,minutes=8*HOUR)
    admin.ok("patch",f"budgets/{b['id']}/",{"state":"finished"}); x=admin.budget(b)["used"]
    r=admin.patch("/api/workspaces/northside/",{"hours_per_day":"6"},format="json"); print("HPD",r.status_code,x,admin.budget(b)["used"])
def test_overview(admin,web,item):
    b=admin.make_budget([{"name":"A","quantity":"1","price":"100"}],project_id=str(web.id),name="Old"); admin.logged(item,minutes=5*HOUR)
    admin.make_budget([D],project_id=str(web.id),name="New")
    print("OVER",[(r["name"],r["attention"]) for r in admin.ok("get",f"projects/{web.id}/overview/")["budgets"]])
def test_kind(admin,web,bakery):
    b=admin.make_budget([],project_id=str(web.id)); u=f"budgets/{b['id']}/suggestions/"
    print("KIND1",[r for r in admin.ok("get",u) if r["name"]=="Design"])
    admin.ok("post","rate-lines/",{"name":"Design","price":"100","unit":"hour","kind_id":None,"client_id":None})
    print("KIND2",[r for r in admin.ok("get",u) if r["name"]=="Design"])
def test_number(admin,web,bakery):
    b=[admin.make_budget(project_id=str(web.id)) for _ in range(2)][1]
    admin.ok("delete",f"budgets/{b['id']}/")
    from plane.bgtasks.deletion_task import hard_delete
    from django.utils import timezone
    Budget.all_objects.filter(pk=b["id"]).update(deleted_at=timezone.now()-timedelta(days=400))
    hard_delete(); print("NUMBER",b["number"],admin.make_budget(project_id=str(web.id))["number"])
def test_perf(admin,web,item,ws):
    b=admin.make_budget([D],project_id=str(web.id)); s=Service.objects.get()
    TimeEntry.objects.bulk_create([TimeEntry(issue=item,project=web,workspace=ws,work_item="x",user=admin.user,date=date(2026,12,1)+timedelta(days=i%14),minutes=30,billable_minutes=30,service=s if i%2 else None) for i in range(20000)])
    for u in ("time/?start=2026-12-01&end=2026-12-31","time/entries/?start=2026-12-01&end=2026-12-31","dashboards/chart/?measure=worth&split=client",f"budgets/{b['id']}/","budgets/",f"budgets/{b['id']}/time/"):
        t=time.time(); admin.ok("get",u); print("PERF",u,round(time.time()-t,2))
