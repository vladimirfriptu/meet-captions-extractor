(function (root) {
  // Tracks which records the optional CLI service already has, so each push
  // carries only what is new or edited. Record text changes in place while a
  // speaker talks, hence the comparison by content and not by id alone.
  function createRelay() {
    let alive = false;
    let sentMeetId = null;
    const sent = new Map();

    function forget() {
      sent.clear();
      sentMeetId = null;
    }

    function setAlive(value) {
      if (value === alive) return;
      alive = value;
      forget();
    }

    function buildPayload(session) {
      if (!alive || !session) return null;
      if (session.meetId !== sentMeetId) {
        sent.clear();
        sentMeetId = session.meetId;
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

    return { isAlive: () => alive, setAlive, buildPayload };
  }

  const api = { createRelay };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.MeetCaptionsRelay = api;
  }
})(typeof self !== 'undefined' ? self : this);
