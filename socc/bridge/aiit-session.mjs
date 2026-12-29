// Uses only the existing signed synthetic OIDC sessions and CSRF contract.
export async function createAiitSession(office, officeLogin, recoveryToken, defaultEmail = 'employee1@example.test') {
  const base = new URL(office.publicUrl);
  if (
    !['http:', 'https:'].includes(base.protocol) ||
    base.hostname !== '127.0.0.1' ||
    base.username ||
    base.password ||
    base.pathname !== '/' ||
    base.search ||
    base.hash
  ) {
    throw Error('Invalid disposable portal origin');
  }
  const sessions = new Map();

  async function sessionFor(email = defaultEmail, expectedRole = 'EMPLOYEE') {
    if (sessions.has(email)) return sessions.get(email);
    const login = await officeLogin(office, email);
    if (!login.cookie) throw Error('Synthetic sign-in failed for ' + email);
    const response = await fetch(new URL('/api/auth/me', base), {
      headers: { cookie: login.cookie },
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw Error('Synthetic profile unavailable');
    const p = await response.json();
    if (
      p.user?.email !== email ||
      (expectedRole && p.user?.roleName !== expectedRole) ||
      typeof p.csrfToken !== 'string' ||
      !p.csrfToken
    ) {
      throw Error('Expected synthetic identity for ' + email);
    }
    const entry = { cookie: login.cookie, csrf: p.csrfToken, user: p.user };
    sessions.set(email, entry);
    return entry;
  }

  // Ensure default employee session works immediately on startup
  await sessionFor(defaultEmail, 'EMPLOYEE');

  async function callAs(email, expectedRole, route, body, additionalHeaders = {}) {
    const { cookie, csrf } = await sessionFor(email, expectedRole);
    const response = await fetch(new URL('/api/' + route, base), {
      method: body ? 'POST' : 'GET',
      headers: {
        cookie,
        origin: base.origin,
        'x-csrf-token': csrf,
        'content-type': 'application/json',
        ...additionalHeaders,
      },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) {
      if (response.status === 401) sessions.delete(email);
      const error = await response.json().catch(() => ({}));
      throw Object.assign(Error(`AIIT ${route.split('?')[0]} HTTP ${response.status}`), {
        status: response.status, code: error.error?.code,
      });
    }
    return response.json();
  }

  const call = (route, body) => callAs(defaultEmail, 'EMPLOYEE', route, body);

  return {
    ...(recoveryToken ? {
      async admitDns(incidentId, payload, email, kind = 'dns') {
        const res = await callAs(email, 'EMPLOYEE', 'tickets', payload, {
          'x-aiit-socc-token': recoveryToken, 'x-aiit-socc-incident': incidentId, 'x-aiit-socc-repair-kind': kind,
        });
        return res.ticket;
      },
      async authorizeLive(id, incidentId, email) {
        const result = await callAs(email, 'EMPLOYEE', 'tickets/' + encodeURIComponent(id) + '/socc-recovery',
          { incidentId, operation:'authorize' }, { 'x-aiit-socc-token': recoveryToken });
        return result.grant;
      },
      referLive(id,incidentId,email) {
        return callAs(email,'EMPLOYEE','tickets/'+encodeURIComponent(id)+'/socc-recovery',
          {incidentId,operation:'refer'},{'x-aiit-socc-token':recoveryToken});
      },
      reconcileDns(id, incidentId, email) {
        return callAs(email, 'EMPLOYEE', 'tickets/' + encodeURIComponent(id) + '/socc-recovery',
          { incidentId }, { 'x-aiit-socc-token': recoveryToken });
      },
    } : {}),
    async find(marker, email = defaultEmail) {
      const role = email.startsWith('it') ? 'IT_ADMIN' : email === 'cto@example.test' ? 'CTO' : 'EMPLOYEE';
      const j = await callAs(email, role, 'tickets?search=' + encodeURIComponent(marker) + '&pageSize=100');
      if (!Array.isArray(j.items) || j.pagination?.total > 100) {
        throw Error('Ticket correlation search ambiguous');
      }
      return j.items.filter(t => typeof t.title === 'string' && t.title.startsWith(marker + ' '));
    },
    async create(payload, email = defaultEmail) {
      const res = await callAs(email, 'EMPLOYEE', 'tickets', payload);
      return res.ticket;
    },
    async createFull(payload, email = defaultEmail) {
      return callAs(email, 'EMPLOYEE', 'tickets', payload);
    },
    detail: (id, email = defaultEmail) => {
      const role = email.startsWith('it') ? 'IT_ADMIN' : email === 'cto@example.test' ? 'CTO' : 'EMPLOYEE';
      return callAs(email, role, 'tickets/' + encodeURIComponent(id), undefined,
        recoveryToken ? { 'x-aiit-socc-token': recoveryToken } : undefined);
    },
    reopen: (id, email = defaultEmail) =>
      callAs(email, 'EMPLOYEE', 'tickets/' + encodeURIComponent(id) + '/transition', {
        status: 'REOPENED',
        notes: 'SOCC independent recovery check failed; synthetic requester rejects proposed resolution.',
      }),
    confirmClose: (id, email = defaultEmail, notes = 'SOCC independent recovery check verified service restoration; synthetic requester confirms closure.') =>
      callAs(email, 'EMPLOYEE', 'tickets/' + encodeURIComponent(id) + '/transition', {
        status: 'CLOSED',
        notes,
      }),
    comment: (id, bodyText, email = defaultEmail, isInternal = false) => {
      const role = email.startsWith('it') ? 'IT_ADMIN' : email === 'cto@example.test' ? 'CTO' : 'EMPLOYEE';
      return callAs(email, role, 'tickets/' + encodeURIComponent(id) + '/comments', {
        body: bodyText,
        isInternal,
      });
    },
    escalateToCto: (id, reason = 'Critical infrastructure, security, or multi-SBU outage requires executive CTO intervention.') =>
      callAs('it1@example.test', 'IT_ADMIN', 'tickets/' + encodeURIComponent(id) + '/escalate-cto', {
        reason,
      }),
    office,
  };
}
