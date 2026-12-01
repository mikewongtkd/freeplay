const base = "/review/api";

async function request(path, options = {}) {
  const response = await fetch(`${base}/${path}`, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const raw = await response.text();
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    throw new Error(
      `${path} returned an invalid response (${response.status}). Check the PHP server log.`,
    );
  }
  if (!response.ok || !payload.ok)
    throw new Error(payload.error?.message || "Prototype API request failed.");
  return payload;
}

export const mockServer = {
  async bootstrap(ring, matchNumber = null, round = 1, requestId = null) {
    const matchQuery = new URLSearchParams({ ring: String(ring) });
    if (matchNumber) {
      matchQuery.set("match", matchNumber);
      matchQuery.set("round", String(round));
    }
    const [match, pssel, reviews] = await Promise.all([
      request(`match.php?${matchQuery.toString()}`),
      request(`pssel.php?ring=${encodeURIComponent(ring)}`),
      request(`review.php?ring=${encodeURIComponent(ring)}${requestId ? `&request=${encodeURIComponent(requestId)}` : ""}`),
    ]);
    return {
      match: match.data,
      scenarios: match.scenarios,
      psselEvents: pssel.data.events,
      reviews: reviews.data.reviews,
      timezone: reviews.data.timezone,
      orphanAurs: reviews.data.orphanAurs || [],
      workflow: reviews.data.workflow,
    };
  },
  review(action, body = {}) {
    return request("review.php", {
      method: "POST",
      body: JSON.stringify({ action, ...body }),
    });
  },
  createRequest(body) {
    return this.review("create-request", body);
  },
  selectReview(body) {
    return this.review("select", body);
  },
  startReview(body) {
    return this.review("start", body);
  },
  markAur(body) {
    return this.review("mark-aur", body);
  },
  resolveWithoutReview(body) {
    return this.review("resolve-without-review", body);
  },
  deleteRequest(body) {
    return this.review("delete-request", body);
  },
  setResult(body) {
    return this.review("set-result", body);
  },
  annotate(body) {
    return this.review("annotate", body);
  },
  saveMatch(body) {
    return request("match.php", {
      method: "POST",
      body: JSON.stringify(body),
    });
  },
  loadMatch(ring, number, round) {
    return request(`match.php?${new URLSearchParams({ring:String(ring),match:number,round:String(round)})}`);
  },
  saveCameraConfig(body) {
    return request("camera-config.php", {
      method: "POST",
      body: JSON.stringify(body),
    });
  },
  reset(body = {}) {
    return this.review("reset", body);
  },
};
