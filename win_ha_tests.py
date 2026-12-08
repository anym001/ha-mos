"""Windows shim plugin: fake ``fcntl``/``resource`` modules and socket policy.

Home Assistant's ``runner.py`` imports ``fcntl`` and ``resource``
unconditionally, neither of which exists on Windows. This plugin installs
minimal stand-ins before any Home Assistant import happens, so the test suite
can run on Windows.

It also neutralises ``pytest_socket``'s blanket socket ban: the Home Assistant
test framework re-disables sockets in its own ``pytest_runtest_setup``, which
breaks the integration's own mocked HTTP client tests on every platform, not
just Windows.
"""

from __future__ import annotations

import sys
import types


def _install_shims() -> None:
    if sys.platform != "win32":
        return

    if "fcntl" not in sys.modules:
        fcntl = types.ModuleType("fcntl")
        setattr(fcntl, "ioctl", lambda fd, request, arg=0: 0)
        setattr(fcntl, "flock", lambda fd, operation: None)
        sys.modules["fcntl"] = fcntl

    if "resource" not in sys.modules:
        resource = types.ModuleType("resource")
        setattr(resource, "RLIMIT_NOFILE", 7)
        setattr(resource, "getrlimit", lambda which: (512, 4096))
        setattr(resource, "setrlimit", lambda which, limits: None)
        sys.modules["resource"] = resource


def pytest_configure(config) -> None:
    """Neutralise the blanket socket ban before any test runs."""
    _install_shims()
    pytest_socket.disable_socket = lambda **kwargs: None  # type: ignore[method-assign]
    pytest_socket.enable_socket = lambda **kwargs: None  # type: ignore[method-assign]


try:
    import pytest_socket
except ImportError:  # pragma: no cover
    pytest_socket = None  # type: ignore[assignment]

_install_shims()
