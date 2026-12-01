# Network Management

Open `/admin/network/index.php` from the FreePlay navigation menu. The page contains the Server and Worker Dashboard previously shown on the main dashboard, plus a device table ordered by ring number and device name (Camera 1, Camera 2, Camera 3, Laptop).

Rings come from registered ingestion cameras, active IVR rings, and configured network devices. Camera addresses use the latest recorded ingestion connection. Each ring has all four device rows; unknown addresses show **Not configured**.

Laptops register automatically when the review app opens. The server records the browser’s connection address and the selected ring in `fpConf.dataDir/network-laptops.json` (or beside the configured ingestion database when dataDir is omitted). The most recent laptop opening a given ring replaces its previous address. This small registry is separate from tournament data; its directory must be writable by PHP. Reverse proxies must preserve the actual client address in the web server’s `REMOTE_ADDR`; untrusted forwarding headers are not used.

Optionally override laptop or camera addresses in the existing `config.json`:

```json
{
  "fpConf": {
    "networkDevices": [
      { "ring": 1, "device": "laptop", "address": "192.168.1.20" },
      { "ring": 1, "device": "camera 1", "address": "192.168.1.21" }
    ]
  }
}
```

Merge this property into the existing `fpConf` object. Valid device names are `camera 1`, `camera 2`, `camera 3`, and `laptop`; rings range from 1 to 14. Addresses must be IPv4 or IPv6 literals. Configured addresses take precedence over recorded camera addresses.

Click **Update latency times** to send one ICMP echo request from the FreePlay server to each known address. The result is network round-trip time in milliseconds, not video replay latency. Each update measures the devices again; measurements are not stored in the tournament database and reset when the page is reloaded. Unreachable devices show **No response**, since offline devices and devices blocking ICMP cannot be distinguished reliably.

The Docker image installs `iputils-ping`. Existing images need rebuilding to include it. Native Linux/Raspbian installations need `ping` installed (usually from `iputils-ping`); macOS uses `/sbin/ping`. Missing ping binaries and insufficient ICMP permissions are reported in the table. Probes use fixed command arguments, validated addresses, eight concurrent processes at most, and bounded timeouts. The ingestion database is opened read-only; probing does not change ingestion or review records.
