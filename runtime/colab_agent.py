"""Chr0m1um Colab Agent foundation.

This module provides an explicit, notebook-local task wrapper. It does not
accept code or shell commands from the dashboard. A future authenticated
transport can subscribe to the emitted events without changing task execution.
"""
from __future__ import annotations

import builtins
import contextlib
import io
import json
import platform
import threading
import time
import traceback
from dataclasses import dataclass
from typing import Any, Callable, Optional


EventSink = Callable[[dict[str, Any]], None]


@dataclass
class AgentEvent:
    type: str
    timestamp: float
    data: dict[str, Any]

    def as_dict(self) -> dict[str, Any]:
        return {
            "type": self.type,
            "timestamp": self.timestamp,
            **self.data,
        }


class Chr0m1umAgent:
    """Notebook-side event and task helper; no remote code execution."""

    def __init__(self, event_sink: Optional[EventSink] = None):
        self.event_sink = event_sink
        self._lock = threading.Lock()
        self._active = True
        self.runtime_info = {
            "runtime_id": platform.node()[:80] or "colab-runtime",
            "python": platform.python_version(),
            "platform": platform.platform(),
        }
        self.emit("agent_ready", runtime=self.runtime_info)

    @property
    def active(self) -> bool:
        return self._active

    def emit(self, event_type: str, **data: Any) -> dict[str, Any]:
        event = AgentEvent(event_type, time.time(), data).as_dict()
        if self.event_sink is not None and self._active:
            try:
                self.event_sink(event)
            except Exception as exc:
                print(f"[Chr0m1um] event sink error: {type(exc).__name__}: {exc}")
        return event

    def deactivate(self) -> None:
        self._active = False
        print("[Chr0m1um] Agent event bridge deactivated.")

    def activate(self) -> None:
        self._active = True
        self.emit("agent_ready", runtime=self.runtime_info)
        print("[Chr0m1um] Agent event bridge activated.")

    def run_task(self, name: str, task: Callable[..., Any], *args: Any, **kwargs: Any) -> Any:
        """Run a pre-defined Python callable and capture text output/input prompts.

        The task must be defined in the notebook by its owner. No source-code
        strings are evaluated and no shell commands are accepted.
        """
        if not self._active:
            raise RuntimeError("Chr0m1um Agent is inactive.")
        if not callable(task):
            raise TypeError("task must be a Python callable, not source code.")

        name = str(name)[:100]
        output = io.StringIO()
        original_input = builtins.input
        started = time.time()
        self.emit("task_started", name=name)

        def tracked_input(prompt: str = "") -> str:
            prompt_text = str(prompt)
            self.emit("input_requested", name=name, prompt=prompt_text)
            answer = original_input(prompt_text)
            self.emit("input_received", name=name)
            return answer

        try:
            with self._lock:
                builtins.input = tracked_input
                try:
                    with contextlib.redirect_stdout(output), contextlib.redirect_stderr(output):
                        result = task(*args, **kwargs)
                finally:
                    builtins.input = original_input

            text_output = output.getvalue()
            if text_output:
                self.emit("task_output", name=name, stream="stdout", text=text_output)
                print(text_output, end="")
            self.emit("task_completed", name=name, duration_seconds=round(time.time() - started, 3))
            return result
        except Exception as exc:
            builtins.input = original_input
            text_output = output.getvalue()
            if text_output:
                self.emit("task_output", name=name, stream="stdout", text=text_output)
                print(text_output, end="")
            details = traceback.format_exc()
            self.emit(
                "task_error",
                name=name,
                error_type=type(exc).__name__,
                message=str(exc)[:500],
                traceback=details[-4000:],
            )
            raise
        finally:
            builtins.input = original_input


def create_agent(event_sink: Optional[EventSink] = None) -> Chr0m1umAgent:
    """Create one agent instance in a Colab notebook."""
    return Chr0m1umAgent(event_sink=event_sink)


def show_runtime_resources() -> dict[str, Any]:
    """Return a best-effort CPU/RAM/GPU snapshot without requiring a GPU."""
    info: dict[str, Any] = {
        "cpu_count": None,
        "cpu_percent": None,
        "ram_total_gib": None,
        "ram_used_gib": None,
        "gpu_name": None,
        "gpu_memory_total_gib": None,
    }
    try:
        import psutil
        info["cpu_count"] = psutil.cpu_count()
        info["cpu_percent"] = psutil.cpu_percent(interval=0.2)
        memory = psutil.virtual_memory()
        info["ram_total_gib"] = round(memory.total / (1024 ** 3), 2)
        info["ram_used_gib"] = round(memory.used / (1024 ** 3), 2)
    except Exception:
        pass
    try:
        import torch
        if torch.cuda.is_available():
            props = torch.cuda.get_device_properties(0)
            info["gpu_name"] = props.name
            info["gpu_memory_total_gib"] = round(props.total_memory / (1024 ** 3), 2)
    except Exception:
        pass
    return info


if __name__ == "__main__":
    print("Chr0m1um Colab Agent module loaded. Import it from a notebook cell.")
