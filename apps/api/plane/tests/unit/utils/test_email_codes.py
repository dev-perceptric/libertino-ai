# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Codes by email that prove who someone is, without signing them in. They count in a real Redis."""

from threading import Barrier, Thread
from uuid import uuid4

import pytest

from plane.settings.redis import redis_instance
from plane.utils.email_codes import CodeEnded, CodeWrong, EmailCode, TooMany

pytestmark = pytest.mark.unit

HOME, OFFICE = "203.0.113.7", "203.0.113.8"


@pytest.fixture
def purpose():
    """Of its own, so nothing has to be cleaned up: every key is gone after ten minutes."""
    return f"proposal:{uuid4()}"


@pytest.fixture
def cleo(purpose):
    return EmailCode(purpose, "cleo@riverside.test", HOME)


def wrong(code):
    return "11111111" if code != "11111111" else "22222222"


def test_it_works_once(cleo):
    code = cleo.issue()
    assert len(code) == 8 and code.isdigit()
    cleo.check(code)
    with pytest.raises(CodeEnded):
        cleo.check(code)


def test_one_that_was_never_asked_for(cleo):
    with pytest.raises(CodeEnded):
        cleo.check("12345678")


def test_it_ends_after_ten_minutes(cleo):
    cleo.issue()
    assert 590 < redis_instance().ttl(cleo.key) <= 600


def test_a_new_code_ends_the_one_before(cleo):
    first, second = cleo.issue(), cleo.issue()
    if first != second:
        with pytest.raises(CodeWrong):
            cleo.check(first)
    cleo.check(second)


def test_five_wrong_tries_each(cleo, purpose):
    code, office = cleo.issue(), EmailCode(purpose, "cleo@riverside.test", OFFICE)
    for _ in range(5):
        with pytest.raises(CodeWrong):
            cleo.check(wrong(code))
    # Also with the right one from now on
    for _ in range(2):
        with pytest.raises(TooMany):
            cleo.check(code)
    office.check(code)


def test_after_25_wrong_tries_its_gone(cleo, purpose):
    code = cleo.issue()
    visitors = [EmailCode(purpose, "cleo@riverside.test", f"203.0.113.{number}") for number in range(6)]
    for number in range(24):
        with pytest.raises(CodeWrong):
            visitors[number // 5].check(wrong(code))
    with pytest.raises(TooMany):
        visitors[4].check(wrong(code))
    with pytest.raises(CodeEnded):
        visitors[5].check(code)


def test_four_codes_each_and_twelve_in_all(purpose):
    for number in range(3):
        visitor = EmailCode(purpose, "cleo@riverside.test", f"203.0.113.{number}")
        for _ in range(4):
            visitor.issue()
        with pytest.raises(TooMany):
            visitor.issue()
    with pytest.raises(TooMany):
        EmailCode(purpose, "cleo@riverside.test", OFFICE).issue()
    # Another address has its own count
    EmailCode(purpose, "ben@riverside.test", OFFICE).issue()


def test_how_the_address_is_written_makes_no_difference(cleo, purpose):
    code = cleo.issue()
    EmailCode(purpose, " Cleo@Riverside.TEST ", HOME).check(code)


def test_codes_for_something_else(cleo, purpose):
    code = EmailCode(f"proposal:{uuid4()}", "cleo@riverside.test", HOME).issue()
    with pytest.raises(CodeEnded):
        cleo.check(code)
    address = f"{uuid4().hex}@riverside.test"
    redis_instance().set(f"magic_{address}", '{"token": "12345678"}', ex=60)
    with pytest.raises(CodeEnded):
        EmailCode(purpose, address, HOME).check("12345678")


def test_letters_are_only_wrong(cleo):
    cleo.issue()
    for nonsense in ("", "códe", "1" * 500):
        with pytest.raises(CodeWrong):
            cleo.check(nonsense)


def test_two_at_once_use_it_once(cleo):
    code, ready, answers = cleo.issue(), Barrier(4), []

    def work():
        ready.wait(timeout=10)
        try:
            cleo.check(code)
            answers.append("used")
        except CodeEnded:
            answers.append("ended")

    threads = [Thread(target=work) for _ in range(4)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=20)
    assert sorted(answers) == ["ended", "ended", "ended", "used"]
