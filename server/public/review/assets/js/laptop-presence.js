/** Register the server-observed browser address without delaying video startup. */
export async function registerReviewLaptop(ring) {
  try {
    const response = await fetch('/admin/network/register.php', {
      method:'POST', headers:{'Content-Type':'application/json','X-FreePlay-Network':'1'},
      body:JSON.stringify({ring}),
    });
    return response.ok;
  } catch { return false; }
}
