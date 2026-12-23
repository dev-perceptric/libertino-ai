# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from io import BytesIO

import pytest
from botocore.exceptions import EndpointConnectionError
from botocore.response import StreamingBody
from botocore.stub import Stubber

from plane.settings.storage import S3Storage


@pytest.mark.unit
class TestReadFile:
    def test_it_reads_the_whole_file(self):
        storage = S3Storage()
        with Stubber(storage.s3_client) as stub:
            stub.add_response(
                "get_object",
                {"Body": StreamingBody(BytesIO(b"%PDF"), 4)},
                {"Bucket": storage.aws_storage_bucket_name, "Key": "a/b.pdf"},
            )
            assert storage.read_file("a/b.pdf") == b"%PDF"

    def test_a_missing_file_is_none(self):
        storage = S3Storage()
        with Stubber(storage.s3_client) as stub:
            stub.add_client_error("get_object", "NoSuchKey")
            assert storage.read_file("a/b.pdf") is None

    def test_storage_that_does_not_answer_is_none(self, monkeypatch):
        storage = S3Storage()

        def fail(**_):
            raise EndpointConnectionError(endpoint_url="http://storage.test")

        monkeypatch.setattr(storage.s3_client, "get_object", fail)
        assert storage.read_file("a/b.pdf") is None
