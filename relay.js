(function (root) {
  // Tracks which records the optional CLI service already has, so each push
  // carries only what is new or edited. Record text changes in place while a
  // speaker talks, hence the comparison by content and not by id alone.
  function createRelay() {
    let alive = false;
    let sentMeetId = null;
    let sentT0 = null;
    const sent = new Map();

    function forget() {
      sent.clear();
      sentMeetId = null;
      sentT0 = null;
    }

    function setAlive(value) {
      if (value === alive) return;
      alive = value;
      forget();
    }

    function buildPayload(session) {
      if (!alive || !session) return null;
      // t0 changes when the user clears the transcript; ids then restart at 1.
      if (session.meetId !== sentMeetId || session.t0 !== sentT0) {
        sent.clear();
        sentMeetId = session.meetId;
        sentT0 = session.t0;
      }
      const changed = [];
      for (const rec of session.records) {
        const signature = `${rec.speaker}\u0000${rec.text}`;
        if (sent.get(rec.id) === signature) continue;
        changed.push(rec);
        sent.set(rec.id, signature);
      }
      if (changed.length === 0) return null;
      return {
        meetId: session.meetId,
        title: session.title,
        startedAt: session.t0,
        records: changed,
      };
    }

    // The service replies with how many records it holds. A different number
    // means it restarted or lost state, so the next payload must be full.
    function acknowledge(storedCount, expectedCount) {
      if (storedCount !== expectedCount) forget();
    }

    return { isAlive: () => alive, setAlive, buildPayload, acknowledge };
  }

  const api = { createRelay };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.MeetCaptionsRelay = api;
  }
})(typeof self !== 'undefined' ? self : this);
