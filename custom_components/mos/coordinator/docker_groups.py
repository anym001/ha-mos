"""
Container group membership for the Docker containers of mos.

``/docker/mos/groups`` lists two kinds of group: the one MOS creates per Compose
stack (``compose: true``) and the ones a user builds by hand in the web UI
(``compose: false``). Only the hand-made kind is about plain containers, and MOS
rejects adding a container to a second group, so each container belongs to at
most one.

A group's ``icon`` is either an MDI icon name or the URL of a PNG. For a URL, MOS
keeps a copy of the picture under its own web root, which the coordinator
prefers over the URL itself.
"""

from typing import Any

# Group fields lifted onto a member container, under the names the entities use.
_GROUP_FIELDS = {
    "id": "group_id",
    "name": "group",
    "index": "group_index",
    "icon": "group_icon_source",
}

_MDI_PREFIX = "mdi:"


def is_picture_source(source: object) -> bool:
    """
    Tell whether a group's ``icon`` names a picture rather than an icon.

    Returns:
        ``True`` for an ``http(s)`` URL.

    """
    return isinstance(source, str) and source.startswith(("http://", "https://"))


def group_icon(source: object) -> str | None:
    """
    Turn a group's ``icon`` into a Home Assistant icon, if it names one.

    MOS stores the bare MDI name (``database``), Home Assistant wants it prefixed.

    Returns:
        The icon (``mdi:database``), or ``None`` for a picture URL or no icon.

    """
    if not isinstance(source, str) or not source.strip() or is_picture_source(source):
        return None
    source = source.strip()
    return source if ":" in source else f"{_MDI_PREFIX}{source}"


def merge_container_groups(
    containers: list[dict[str, Any]],
    groups: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """
    Stamp each container with the hand-made group it belongs to.

    A container outside every group keeps the fields absent rather than set to
    ``None``, so its state sensor carries no group attribute at all.

    Returns:
        The containers, each with the ``_GROUP_FIELDS`` added where a group holds it.

    """
    by_member: dict[str, dict[str, Any]] = {}
    for group in groups:
        if group.get("compose") is not False:
            continue
        for member in group.get("containers") or []:
            by_member.setdefault(member, group)
    merged: list[dict[str, Any]] = []
    for container in containers:
        stripped = {key: value for key, value in container.items() if key not in _GROUP_FIELDS.values()}
        group = by_member.get(container.get("name") or "")
        if group is None:
            merged.append(stripped)
            continue
        merged.append(
            {**stripped, **{target: group[source] for source, target in _GROUP_FIELDS.items() if source in group}}
        )
    return merged


def carry_forward_container_groups(
    containers: list[dict[str, Any]],
    previous: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """
    Re-attach the group fields from the previous poll's containers.

    The group list is a separate endpoint that can fail on its own; without this,
    one failed request would drop every container's group while the container
    list itself answered fine.

    Returns:
        The containers, each with the ``_GROUP_FIELDS`` it had last poll.

    """
    by_name = {container.get("name"): container for container in previous}
    carried: list[dict[str, Any]] = []
    for container in containers:
        before = by_name.get(container.get("name")) or {}
        carried.append({**container, **{field: before[field] for field in _GROUP_FIELDS.values() if field in before}})
    return carried
