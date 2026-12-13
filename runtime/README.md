# Chr0m1um Colab Runtime

This folder contains two separate pieces:

- `colab_telemetry.py`: the existing read-only health reporter. It remains unchanged and continues sending CPU, RAM, GPU, and Chromium status to the existing Worker endpoint.
- `colab_agent.py`: a notebook-local foundation for wrapping explicitly defined Python tasks and emitting task lifecycle, text output, and input-prompt events.

## 1. Keep the runtime token in Colab Secrets

In Colab, open the Secrets panel (key icon), add:

- Name: `CHR0M1UM_RUNTIME_TOKEN`
- Value: the runtime ingestion token already configured for this deployment

Enable notebook access for that secret. Do not paste the token into a notebook cell or commit it to GitHub.

## 2. Download and start the agent

Run this in a Colab cell. This example downloads the file from the feature branch for review/testing:

```python
from urllib.request import urlretrieve

agent_url = "https://raw.githubusercontent.com/aiden12910-12910/Chr0m1um_24/feature/colab-agent-foundation/runtime/colab_agent.py"
urlretrieve(agent_url, "/content/colab_agent.py")

from colab_agent import create_agent, show_runtime_resources
agent = create_agent()
print(show_runtime_resources())
```

## 3. Run an explicitly defined task

Define the Python function in the notebook, then pass the function object to the agent. The agent does not evaluate source-code strings and does not accept shell commands.

```python
def example_task():
    print("Task started")
    name = input("Enter a name: ")
    print("Hello,", name)

agent.run_task("example-task", example_task)
```

The wrapper emits events for task start/completion/errors, captured text output, and input prompts/responses. In this first stage, `input()` is still answered through Colab's native notebook prompt. The events are local unless an event sink is explicitly supplied; the existing Worker has not been changed and no dashboard transport is connected yet.

The wrapper only captures tasks run through `agent.run_task(...)`. It does not transparently capture every arbitrary notebook cell, rich display output, or widgets. This is intentional: it avoids exposing a general-purpose remote code execution endpoint.

## 4. Keep existing telemetry running

The existing telemetry reporter remains separate. Download it if it is not already in `/content`:

```python
urlretrieve(
    "https://raw.githubusercontent.com/aiden12910-12910/Chr0m1um_24/main/runtime/colab_telemetry.py",
    "/content/colab_telemetry.py",
)
```

Then run the existing reporter in its own cell:

```python
from google.colab import userdata
import os
os.environ["CHR0M1UM_RUNTIME_TOKEN"] = userdata.get("CHR0M1UM_RUNTIME_TOKEN")

!pip -q install psutil
%run /content/colab_telemetry.py
```

The reporter sends CPU, memory, GPU, and Chromium process status every 30 seconds. The dashboard treats reports older than 90 seconds as stale. Stop the reporter with the notebook cell stop button.

## Existing API

- Status: `GET /api/status`
- Telemetry ingestion: `POST /api/runtime/report`
- Authentication: `Authorization: Bearer <runtime-token>`

The ingestion token remains a Cloudflare Worker secret. Never put it in frontend code, public notebooks, or GitHub.

## Current scope and limitations

- The remote-browser milestone adds Panel HTML/JavaScript, a Pages ticket function, and a canonical Worker source under `worker/`. Existing OAuth and telemetry reporter logic remain separate.
- Live browser transport is implemented by the remote-browser bridge documented in `REMOTE_DESKTOP.md`; the Worker source must be deployed separately from the Pages repository.
- Deactivating this helper stops its event emission; it does not shut down the Google Colab VM.
- Colab may disconnect or reclaim runtimes and is not a permanently available server.


## Remote Chromium browser

The interactive browser bridge is documented in [REMOTE_DESKTOP.md](./REMOTE_DESKTOP.md). It is separate from the read-only telemetry reporter and the notebook task helper.

The bridge requires the existing `CHR0M1UM_RUNTIME_TOKEN` Colab Secret and the Pages/Worker `PANEL_BRIDGE_SECRET` configuration described in that guide. It does not modify or replace `colab_telemetry.py`.
