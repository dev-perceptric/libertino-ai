# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""A report as rows of cells, for files and emails."""

# Module imports
from plane.utils.reporting.words import value_word


class Table:
    """The columns of a file: first what it's split by, then the columns of the report."""

    def __init__(self, run, words):
        self.run = run
        self.words = words
        self.groups = [(key, run.source.fact(key).kind) for key in run.groups]
        self.columns = [(key, run.source.column(key).kind) for key in run.visible]
        self.shown = [*self.groups, *self.columns]
        self.kinds = [kind for _, kind in self.shown]

    def header(self):
        return [self.words[key] for key, _ in self.shown]

    def row(self, row):
        return [
            *(self.group_value(*group, row, place) for place, group in enumerate(self.groups)),
            *(value_word(self.words, kind, row["values"][key]) for key, kind in self.columns),
        ]

    def group_value(self, key, kind, row, place):
        found = row["keys"][place]
        if found is None:
            return self.words.get(f"none.{kind}", self.words["none"])
        return row["names"][place] or value_word(self.words, kind, found)

    def total(self):
        numbers = [self.run.totals.get(key) for key, _ in self.columns]
        cells = [*(None for _ in self.groups), *numbers]
        if cells and cells[0] is None:
            cells[0] = self.words["total"]
        return cells
