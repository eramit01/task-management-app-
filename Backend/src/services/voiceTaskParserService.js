const {
  addDaysToDateString,
  getDayOfWeek,
  isValidDateString,
} = require('../utils/dateUtils');

const MONTH_MAP = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

const WEEKDAY_MAP = {
  sunday: 0, sun: 0, raviwar: 0, itwaar: 0,
  monday: 1, mon: 1, somwar: 1, somvaar: 1,
  tuesday: 2, tue: 2, mangalwar: 2, mangalvaar: 2,
  wednesday: 3, wed: 3, budhwar: 3, budhvaar: 3,
  thursday: 4, thu: 4, thurs: 4, guruwar: 4, guruvaar: 4,
  friday: 5, fri: 5, shukrawar: 5, shukravaar: 5,
  saturday: 6, sat: 6, shaniwar: 6, shanivaar: 6,
};

function escapeRegex(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function nextWeekdayDate(todayIST, targetDow) {
  const currentDow = getDayOfWeek(todayIST);
  let delta = (targetDow - currentDow + 7) % 7;
  if (delta === 0) delta = 7;
  return addDaysToDateString(todayIST, delta);
}

function parseDateExpression(text, todayIST) {
  const lower = text.toLowerCase();
  const matchedPhrases = [];
  let dueDate = todayIST;
  let found = false;

  // 1. Explicit YYYY-MM-DD
  const isoMatch = lower.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (isoMatch && isValidDateString(isoMatch[1])) {
    dueDate = isoMatch[1];
    matchedPhrases.push(isoMatch[0]);
    found = true;
  }

  // 2. Explicit DD Month or Month DD (e.g., "15 Jan", "Jan 15", "15th January")
  if (!found) {
    const dmy = lower.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s+(\d{4}))?\b/);
    const mdy = lower.match(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?(?:\s+(\d{4}))?\b/);
    const m = dmy || mdy;
    if (m) {
      const day = Number(dmy ? m[1] : m[2]);
      const monthName = dmy ? m[2] : m[1];
      const monthNum = MONTH_MAP[monthName];
      const curYear = Number(todayIST.slice(0, 4));
      let year = m[3] ? Number(m[3]) : curYear;
      let candidate = `${year}-${String(monthNum).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      if (!m[3] && isValidDateString(candidate) && candidate < todayIST) {
        year += 1;
        candidate = `${year}-${String(monthNum).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      }
      if (isValidDateString(candidate)) {
        dueDate = candidate;
        matchedPhrases.push(m[0]);
        found = true;
      }
    }
  }

  // 3. Relative: "day after tomorrow" / "parso"
  if (!found) {
    const parso = lower.match(/\b(day after tomorrow|parso|parson)\b|परसों/);
    if (parso) {
      dueDate = addDaysToDateString(todayIST, 2);
      matchedPhrases.push(parso[0]);
      found = true;
    }
  }

  // 4. Relative: "tomorrow" / "kal"
  if (!found) {
    const tom = lower.match(/\b(tomorrow|tmrw|kal)\b|कल/);
    if (tom) {
      dueDate = addDaysToDateString(todayIST, 1);
      matchedPhrases.push(tom[0]);
      found = true;
    }
  }

  // 5. Relative: "today" / "aaj"
  if (!found) {
    const tod = lower.match(/\b(today|aaj)\b|आज/);
    if (tod) {
      dueDate = todayIST;
      matchedPhrases.push(tod[0]);
      found = true;
    }
  }

  // 6. Relative: "in X days" / "X din mein" / "X din baad"
  if (!found) {
    const inDays = lower.match(/\b(?:in\s+)?(\d{1,2})\s*(?:days?|din(?:\s*(?:mein|me|baad|tak))?)\b/);
    if (inDays) {
      const n = Math.min(90, Math.max(1, Number(inDays[1])));
      dueDate = addDaysToDateString(todayIST, n);
      matchedPhrases.push(inDays[0]);
      found = true;
    }
  }

  // 7. Relative: "next week" / "agle hafte"
  if (!found) {
    const nextWk = lower.match(/\b(next week|agle hafte|agale hafte)\b/);
    if (nextWk) {
      dueDate = addDaysToDateString(todayIST, 7);
      matchedPhrases.push(nextWk[0]);
      found = true;
    }
  }

  // 8. Weekday names (English & Hinglish)
  if (!found) {
    for (const [word, dow] of Object.entries(WEEKDAY_MAP)) {
      const rx = new RegExp(`\\b(?:next\\s+|this\\s+|on\\s+|by\\s+)?${word}\\b`, 'i');
      const m = lower.match(rx);
      if (m) {
        dueDate = nextWeekdayDate(todayIST, dow);
        matchedPhrases.push(m[0]);
        found = true;
        break;
      }
    }
  }

  return { startDate: todayIST, dueDate, matchedPhrases };
}

function matchEmployeesInTranscript(text, employees) {
  const matched = [];
  const matchedTokens = [];
  const seen = new Set();

  for (const emp of employees) {
    const idStr = String(emp._id);
    if (seen.has(idStr)) continue;

    // 1. Match Employee Number (e.g., EMP001)
    if (emp.employeeNumber) {
      const numRx = new RegExp(`\\b${escapeRegex(emp.employeeNumber)}\\b`, 'i');
      const mNum = text.match(numRx);
      if (mNum) {
        seen.add(idStr);
        matched.push(emp);
        matchedTokens.push(mNum[0]);
        continue;
      }
    }

    // 2. Match Full Name
    if (emp.name && emp.name.trim().length >= 2) {
      const fullRx = new RegExp(`\\b${escapeRegex(emp.name.trim())}\\b`, 'i');
      const mFull = text.match(fullRx);
      if (mFull) {
        seen.add(idStr);
        matched.push(emp);
        matchedTokens.push(mFull[0]);
        continue;
      }

      // 3. Match First Name (at least 3 chars to avoid false hits)
      const firstName = emp.name.trim().split(/\s+/)[0];
      if (firstName && firstName.length >= 3) {
        const firstRx = new RegExp(`\\b${escapeRegex(firstName)}\\b`, 'i');
        const mFirst = text.match(firstRx);
        if (mFirst) {
          seen.add(idStr);
          matched.push(emp);
          matchedTokens.push(mFirst[0]);
        }
      }
    }
  }

  return { matchedEmployees: matched, matchedTokens };
}

function parsePriority(text) {
  const lower = text.toLowerCase();
  const matchedTokens = [];

  const urgentRx = /\b(urgent|urgently|asap|immediately|emergency|turant|jaldi|abhi)\b|तुरंत|अर्जेंट|जल्दी/gi;
  const highRx = /\b(high\s*priority|important|zaroori|jaroori|high)\b|जरूरी/gi;
  const lowRx = /\b(low\s*priority|low|aram\s*se|whenever)\b/gi;

  const uMatches = lower.match(urgentRx);
  if (uMatches) {
    matchedTokens.push(...uMatches);
    return { priority: 'urgent', isUrgent: true, matchedTokens };
  }
  const hMatches = lower.match(highRx);
  if (hMatches) {
    matchedTokens.push(...hMatches);
    return { priority: 'high', isUrgent: false, matchedTokens };
  }
  const lMatches = lower.match(lowRx);
  if (lMatches) {
    matchedTokens.push(...lMatches);
    return { priority: 'low', isUrgent: false, matchedTokens };
  }
  return { priority: 'medium', isUrgent: false, matchedTokens };
}

function cleanTaskTitle(transcript, tokensToStrip) {
  let cleaned = String(transcript || '');

  // Strip matched dates, employee names, priority words
  for (const tok of tokensToStrip) {
    if (!tok) continue;
    cleaned = cleaned.replace(new RegExp(escapeRegex(tok), 'ig'), ' ');
  }

  // Strip common English & Hindi/Hinglish command phrases
  const fillerPatterns = [
    /\b(please|pls|hey|ok|okay)\b/gi,
    /\b(assign|create|add|make|give|send|schedule)\s+(a\s+|an\s+|new\s+)?(task|work|kaam)?\b/gi,
    /\b(task|kaam)\s+(assign|de\s*do|bhej\s*do|karo|karna\s*hai|karwa\s*do)\b/gi,
    /\b(assign\s*karo|assign\s*kar\s*do|de\s*do|bhej\s*do|karo|karna\s*hai|kar\s*do)\b/gi,
    /\b(due\s*(?:on|by|date)?|deadline|by|until|till|tak|ke\s*liye|ko|aur|and|to|for)\b/gi,
    /टास्क|असाइन|करो|कर\s*दो|को|तक|और|काम/g,
  ];
  for (const rx of fillerPatterns) {
    cleaned = cleaned.replace(rx, ' ');
  }

  cleaned = cleaned
    .replace(/[,:;.\-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) {
    cleaned = String(transcript || '').trim().slice(0, 120);
  }

  // Capitalize first letter
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

async function tryParseWithClaude({ transcript, employees, todayIST }) {
  const apiKey = (process.env.ANTHROPIC_API_KEY || '').trim();
  if (!apiKey) return null;

  const empDirectory = employees.map((e) => ({
    id: String(e._id),
    employeeNumber: e.employeeNumber,
    name: e.name,
    department: e.department || '',
  }));

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);

  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: process.env.CLAUDE_VOICE_MODEL || 'claude-3-5-haiku-latest',
        max_tokens: 400,
        system:
          'You parse spoken English, Hindi, or Hinglish task assignment commands into strict JSON only (no markdown). ' +
          `Today in India (IST) is ${todayIST}. ` +
          'Return JSON: {"title": string, "description": string, "assigneeIds": string[], "priority": "low"|"medium"|"high"|"urgent", "isUrgent": boolean, "startDate": "YYYY-MM-DD", "dueDate": "YYYY-MM-DD"}.',
        messages: [
          {
            role: 'user',
            content: `Active employees: ${JSON.stringify(empDirectory)}\nSpoken command: "${transcript}"`,
          },
        ],
      }),
      signal: controller.signal,
    });

    if (!res.ok) return null;
    const data = await res.json();
    const rawText = data?.content?.[0]?.text || '';
    const jsonMatch = rawText.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return null;
    const parsed = JSON.parse(jsonMatch[0]);

    const validEmpMap = new Map(employees.map((e) => [String(e._id), e]));
    const matchedEmployees = (Array.isArray(parsed.assigneeIds) ? parsed.assigneeIds : [])
      .map((id) => validEmpMap.get(String(id)))
      .filter(Boolean);

    const startDate = isValidDateString(parsed.startDate) ? parsed.startDate : todayIST;
    const dueDate = isValidDateString(parsed.dueDate) && parsed.dueDate >= startDate ? parsed.dueDate : startDate;
    const priority = ['low', 'medium', 'high', 'urgent'].includes(parsed.priority) ? parsed.priority : 'medium';
    const isUrgent = Boolean(parsed.isUrgent || priority === 'urgent');

    return {
      title: String(parsed.title || transcript).trim().slice(0, 200),
      description: String(parsed.description || `Voice command: "${transcript}"`).trim(),
      assigneeIds: matchedEmployees.map((e) => e._id),
      matchedEmployees: matchedEmployees.map((e) => ({
        _id: e._id,
        name: e.name,
        employeeNumber: e.employeeNumber,
      })),
      priority: isUrgent ? 'urgent' : priority,
      isUrgent,
      startDate,
      dueDate,
      parserUsed: 'claude',
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function parseVoiceTaskCommand({ transcript, employees = [], todayIST }) {
  const raw = String(transcript || '').trim();
  if (!raw) {
    throw new Error('Spoken text is empty.');
  }

  // Optional Claude AI upgrade when ANTHROPIC_API_KEY is configured
  const claudeParsed = await tryParseWithClaude({ transcript: raw, employees, todayIST });
  if (claudeParsed) return claudeParsed;

  // Built-in fast English + Hindi/Hinglish parser
  const { matchedEmployees, matchedTokens: empTokens } = matchEmployeesInTranscript(raw, employees);
  const { startDate, dueDate, matchedPhrases: dateTokens } = parseDateExpression(raw, todayIST);
  const { priority, isUrgent, matchedTokens: prioTokens } = parsePriority(raw);
  const title = cleanTaskTitle(raw, [...empTokens, ...dateTokens, ...prioTokens]);

  return {
    title,
    description: `Voice command: "${raw}"`,
    assigneeIds: matchedEmployees.map((e) => e._id),
    matchedEmployees: matchedEmployees.map((e) => ({
      _id: e._id,
      name: e.name,
      employeeNumber: e.employeeNumber,
    })),
    priority,
    isUrgent,
    startDate,
    dueDate,
    parserUsed: 'builtin',
  };
}

module.exports = {
  parseVoiceTaskCommand,
};
