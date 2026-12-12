# Chr0m1um_24 runtime telemetry

This agent sends **read-only health telemetry** from a Colab runtime to the dashboard. It does not provide remote browser control, screen streaming, input injection, or command execution.

## 1. Store the token in Colab Secrets

In Colab, open the Secrets panel (key icon), add:

- Name: `CHR0M1UM_RUNTIME_TOKEN`
- Value: the runtime ingestion token generated for this deployment

Enable notebook access for that secret. Do not paste the token into a notebook cell or commit it to GitHub.

## 2. Start the reporter

Run this in a Colab cell:

```python
from google.colab import userdata
import os
os.environ["CHR0M1UM_RUNTIME_TOKEN"] = userdata.get("CHR0M1UM_RUNTIME_TOKEN")

!pip -q install psutil
%run /content/colab_telemetry.py
```

If the file is not in `/content`, download `runtime/colab_telemetry.py` from this repository into the Colab session first.

The reporter sends CPU, memory, GPU, and Chromium process status every 30 seconds. The dashboard treats reports older than 90 seconds as stale. Stop the loop with the notebook's stop button.

## API

- Status: `GET /api/status`
- Telemetry ingestion: `POST /api/runtime/report`
- Authentication: `Authorization: Bearer <runtime-token>`

The ingestion token is stored as a Cloudflare Worker secret. Never put it in frontend code, public notebooks, or GitHub.
