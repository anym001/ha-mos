"""Tests for lifting hand-made container groups onto the Docker containers."""

from typing import Any

import pytest

from custom_components.mos.coordinator.docker_groups import (
    carry_forward_container_groups,
    group_icon,
    merge_container_groups,
)


def _group(**overrides: Any) -> dict[str, Any]:
    """Build a hand-made group holding PushBits."""
    return {
        "id": "1787846094450",
        "name": "media",
        "index": 2,
        "containers": ["PushBits"],
        "icon": None,
        "compose": False,
        **overrides,
    }


def test_group_name_and_index_are_lifted_onto_the_member() -> None:
    """A member container gets the group's name and its position in the MOS UI."""
    merged = merge_container_groups([{"name": "PushBits"}], [_group()])

    assert merged == [
        {"name": "PushBits", "group_id": "1787846094450", "group": "media", "group_index": 2, "group_icon_source": None}
    ]


def test_container_outside_every_group_gets_no_group_fields() -> None:
    """No group means the fields are absent, not ``None``."""
    merged = merge_container_groups([{"name": "nginx"}], [_group()])

    assert merged == [{"name": "nginx"}]


def test_compose_groups_are_ignored() -> None:
    """A Compose stack's auto-created group is not a membership of a plain container."""
    merged = merge_container_groups([{"name": "PushBits"}], [_group(compose=True)])

    assert merged == [{"name": "PushBits"}]


def test_leaving_a_group_drops_the_fields() -> None:
    """A container carried forward with last poll's group loses it once the group list no longer names it."""
    merged = merge_container_groups(
        [
            {
                "name": "PushBits",
                "group_id": "1787846094450",
                "group": "media",
                "group_index": 2,
                "group_icon_source": None,
            }
        ],
        [],
    )

    assert merged == [{"name": "PushBits"}]


def test_group_fields_survive_a_failed_group_request() -> None:
    """When only the group list fails, each container keeps the group it had last poll."""
    previous = merge_container_groups([{"name": "PushBits"}, {"name": "nginx"}], [_group()])

    carried = carry_forward_container_groups([{"name": "PushBits"}, {"name": "nginx"}], previous)

    assert carried == [
        {
            "name": "PushBits",
            "group_id": "1787846094450",
            "group": "media",
            "group_index": 2,
            "group_icon_source": None,
        },
        {"name": "nginx"},
    ]


@pytest.mark.parametrize(
    ("source", "expected"),
    [
        ("database", "mdi:database"),
        ("mdi:database", "mdi:database"),
        ("https://example.com/media.png", None),
        ("", None),
        (None, None),
    ],
)
def test_group_icon_reads_the_mdi_name_and_leaves_pictures_alone(source: object, expected: str | None) -> None:
    """A bare name gets the prefix Home Assistant expects; a URL is a picture, not an icon."""
    assert group_icon(source) == expected
