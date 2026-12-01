'use strict';
const update = document.getElementById('update-latencies');
const status = document.getElementById('latency-status');
const labels = {not_configured:'Not configured',not_measured:'Not measured',unreachable:'No response',permission_denied:'Ping permission denied',probe_unavailable:'Ping unavailable'};
update.addEventListener('click', async()=>{
  update.disabled = true; update.textContent = 'Updating…';
  status.textContent = 'Checking device latency. Unreachable devices may take a few seconds.';
  try {
    const response = await fetch('/admin/network/api.php',{method:'POST',headers:{'X-FreePlay-Network':'1'}});
    const payload = await response.json();
    if (!response.ok || !payload.ok) throw new Error(payload.error || 'Latency update failed.');
    const body = document.getElementById('device-rows'); body.replaceChildren();
    for (const device of payload.devices) {
      const row = document.createElement('tr');
      for (const text of [device.ring,device.device[0].toUpperCase()+device.device.slice(1),device.status === 'reachable' ? `${device.lessThan ? '<' : ''}${device.latencyMs.toFixed(2)}` : labels[device.status] || 'Unavailable']) {
        const cell = document.createElement('td'); cell.textContent = text; row.append(cell);
      }
      if (device.address) { const address=document.createElement('div'); address.className='small text-secondary'; address.textContent=device.address; row.children[1].append(address); }
      body.append(row);
    }
    status.textContent = `Checked ${payload.checkedAt}. No response may mean the device is offline or blocks ping.${payload.warning ? ' '+payload.warning : ''}`;
  } catch(error) { status.textContent = error.message; }
  finally { update.disabled = false; update.textContent = 'Update latency times'; }
});
