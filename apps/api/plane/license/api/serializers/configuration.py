# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from .base import BaseSerializer
from plane.license.models import InstanceConfiguration
from plane.license.utils.encryption import decrypt_data


# Whoever has these can move money, so nobody reads them back. The answer only says whether they're filled in
WRITE_ONLY = ("STRIPE_SECRET_KEY", "STRIPE_MESSAGE_SECRET")


class InstanceConfigurationSerializer(BaseSerializer):
    class Meta:
        model = InstanceConfiguration
        fields = "__all__"

    def to_representation(self, instance):
        data = super().to_representation(instance)
        if instance.key in WRITE_ONLY:
            return {**data, "value": "", "is_filled_in": bool(instance.value and decrypt_data(instance.value))}
        # Decrypt secrets value
        if instance.is_encrypted and instance.value is not None:
            data["value"] = decrypt_data(instance.value)

        return data
