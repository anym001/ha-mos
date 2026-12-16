"""Present the image versions MOS reports for a Docker container."""

from typing import Final

_DIGEST_PREFIX: Final = "sha256:"
# Docker's own short-ID length, as ``docker images`` prints it.
_SHORT_DIGEST_LENGTH: Final = 12


def short_image_version(value: str | None) -> str | None:
    """Return an image tag as is, a ``sha256:`` digest in Docker's 12-character short form, and nothing for empty."""
    if not value:
        return None
    if value.startswith(_DIGEST_PREFIX):
        return value.removeprefix(_DIGEST_PREFIX)[:_SHORT_DIGEST_LENGTH]
    return value
