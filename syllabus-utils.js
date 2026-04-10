const FIRST_YEAR_SYLLABUS = require("./first-year-syllabus.json");

const LOOKUP_STOPWORDS = new Set([
    "a",
    "an",
    "and",
    "basic",
    "course",
    "engineering",
    "for",
    "i",
    "ii",
    "in",
    "introduction",
    "lab",
    "of",
    "the",
    "to"
]);

function collapseWhitespace(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
}

function normalizeLookupText(value) {
    return collapseWhitespace(value)
        .toLowerCase()
        .replace(/[^a-z0-9+\s]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}

function tokenizeLookupText(value) {
    return normalizeLookupText(value)
        .split(/\s+/)
        .filter(Boolean)
        .map((token) => {
            if (token.endsWith("ies") && token.length > 4) {
                return `${token.slice(0, -3)}y`;
            }

            if (token.endsWith("s") && token.length > 4 && !token.endsWith("ss")) {
                return token.slice(0, -1);
            }

            return token;
        })
        .filter((token) => token.length > 1)
        .filter((token) => !LOOKUP_STOPWORDS.has(token));
}

function getSubjectLookupText(subject) {
    return [
        subject.title,
        subject.shortName,
        ...(subject.aliases || []),
        ...(subject.topics || [])
    ].filter(Boolean).join(" ");
}

function scoreSyllabusSubject(subject, query) {
    const queryTokens = tokenizeLookupText(query);

    if (!queryTokens.length) {
        return 0;
    }

    const subjectTokens = new Set(tokenizeLookupText(getSubjectLookupText(subject)));
    const titleTokens = new Set(tokenizeLookupText(`${subject.title} ${subject.shortName || ""}`));
    let score = 0;

    queryTokens.forEach((token) => {
        if (titleTokens.has(token)) {
            score += 4;
        } else if (subjectTokens.has(token)) {
            score += 2;
        }
    });

    const normalizedQuery = normalizeLookupText(query);
    const normalizedTitle = normalizeLookupText(`${subject.title} ${subject.shortName || ""}`);

    if (normalizedQuery && normalizedTitle.includes(normalizedQuery)) {
        score += 6;
    }

    if ((subject.aliases || []).some((alias) => normalizeLookupText(alias) === normalizedQuery)) {
        score += 6;
    }

    return score;
}

function sortSubjectsByMatch(query, maxResults = 3) {
    return FIRST_YEAR_SYLLABUS.subjects
        .map((subject) => ({
            ...subject,
            matchScore: scoreSyllabusSubject(subject, query)
        }))
        .filter((subject) => subject.matchScore > 0)
        .sort((left, right) => right.matchScore - left.matchScore || left.semester - right.semester || left.title.localeCompare(right.title))
        .slice(0, maxResults);
}

function findSyllabusSubject(subjectName) {
    const normalizedInput = normalizeLookupText(subjectName);

    if (!normalizedInput) {
        return null;
    }

    return FIRST_YEAR_SYLLABUS.subjects.find((subject) => {
        if (normalizeLookupText(subject.title) === normalizedInput) {
            return true;
        }

        if (normalizeLookupText(subject.shortName || "") === normalizedInput) {
            return true;
        }

        return (subject.aliases || []).some((alias) => normalizeLookupText(alias) === normalizedInput);
    }) || sortSubjectsByMatch(subjectName, 1)[0] || null;
}

function findRelevantSyllabusSubjects(query, maxResults = 3) {
    return sortSubjectsByMatch(query, maxResults);
}

function buildSyllabusContext(subject, selectedTopic = "") {
    if (!subject) {
        return "";
    }

    const exactTopic = (subject.topics || []).find((topic) => normalizeLookupText(topic) === normalizeLookupText(selectedTopic));
    const fallbackTopics = (subject.topics || []).slice(0, 6);
    const syllabusScope = exactTopic
        ? [exactTopic, ...fallbackTopics.filter((topic) => topic !== exactTopic)].slice(0, 6)
        : fallbackTopics;

    return [
        `Subject: ${subject.title}`,
        `Short name: ${subject.shortName || subject.title}`,
        `Semester: ${subject.semester}`,
        `Course code: ${subject.code}`,
        `Kind: ${subject.kind}`,
        `Selected topic: ${exactTopic || selectedTopic || "Not specified"}`,
        `Syllabus topics: ${syllabusScope.join(", ")}`
    ].join("\n");
}

module.exports = {
    FIRST_YEAR_SYLLABUS,
    buildSyllabusContext,
    findRelevantSyllabusSubjects,
    findSyllabusSubject
};
