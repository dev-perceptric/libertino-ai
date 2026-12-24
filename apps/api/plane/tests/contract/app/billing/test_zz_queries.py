"""Scratch: puts an old answer in the cache, as another suite would."""
from django.core.cache import cache
from plane.utils.cache import generate_cache_key


def test_old_answer():
    cache.set(generate_cache_key("/api/instances/configurations/", None), {"data": [], "status": 200}, 600)
