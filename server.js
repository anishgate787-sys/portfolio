require("dotenv").config();
const express = require("express");
const cors = require("cors");
const bodyParser = require("body-parser");
const path = require("path");
const {
    FIRST_YEAR_SYLLABUS,
    buildSyllabusContext,
    findRelevantSyllabusSubjects,
    findSyllabusSubject
} = require("./syllabus-utils");

const app = express();
const PORT = process.env.PORT || 3000;
const GROQ_API_KEY = (process.env.GROQ_API_KEY || "").trim();
const GROQ_MODEL = process.env.GROQ_MODEL || "openai/gpt-oss-20b";

const pyqCache = new Map();
const vivaPool = new Map();


function getVivaPoolKey(subject, topic) {
    return `${subject}|||${topic}`;
}

const QUESTION_OPENERS = /\b(?:what|define|explain|describe|discuss|compare|differentiate|distinguish|write|state|list|mention|draw|prepare|develop|illustrate|implement|how)\b/i;
const EXAM_METADATA_PATTERNS = [
    /\b(?:max(?:imum)? marks|time(?: allowed)?|duration|semester|subject(?: code)?|paper(?: code)?|course(?: code)?|roll no|attempt any|answer any|all questions carry|section\s+[a-z]|part\s+[a-z]|branch|university|session)\b/i,
    /^\s*(?:section|part|unit|semester)\s*[-:a-z0-9 ]*$/i,
    /^\s*(?:q(?:uestion)?\s*)?\d+\s*$/i,
    /^\s*\d+\s*(?:marks?|m)\s*$/i,
    /^\s*\d{4}\s*(?:-|\/)\s*\d{2,4}\s*$/i
];
const TOPIC_STOPWORDS = new Set([
    "a",
    "an",
    "and",
    "any",
    "are",
    "as",
    "be",
    "between",
    "briefly",
    "by",
    "comment",
    "compare",
    "define",
    "describe",
    "differentiate",
    "discuss",
    "distinguish",
    "do",
    "does",
    "draw",
    "elaborate",
    "example",
    "examples",
    "explain",
    "find",
    "for",
    "from",
    "give",
    "how",
    "illustrate",
    "implement",
    "in",
    "into",
    "it",
    "its",
    "is",
    "its",
    "list",
    "mention",
    "note",
    "notes",
    "one",
    "of",
    "on",
    "or",
    "prepare",
    "show",
    "short",
    "state",
    "ten",
    "the",
    "their",
    "these",
    "this",
    "those",
    "three",
    "to",
    "two",
    "use",
    "uses",
    "using",
    "four",
    "five",
    "six",
    "seven",
    "eight",
    "nine",
    "what",
    "when",
    "where",
    "why",
    "with",
    "without",
    "write"
]);
const GENERIC_TOPIC_WORDS = new Set([
    "addition",
    "algorithm",
    "algorithms",
    "answer",
    "answers",
    "concept",
    "concepts",
    "diagram",
    "diagrams",
    "division",
    "flowchart",
    "flowcharts",
    "header",
    "language",
    "library",
    "mark",
    "marks",
    "multiplication",
    "number",
    "paper",
    "problem",
    "problems",
    "program",
    "programming",
    "question",
    "questions",
    "section",
    "subject",
    "subtraction",
    "syntax",
    "topic",
    "topics",
    "unit"
]);
const ACRONYM_DISPLAY = {
    api: "API",
    apis: "APIs",
    cpu: "CPU",
    css: "CSS",
    dbms: "DBMS",
    dfs: "DFS",
    html: "HTML",
    http: "HTTP",
    json: "JSON",
    oop: "OOP",
    oops: "OOP",
    os: "OS",
    sql: "SQL",
    ui: "UI",
    ux: "UX",
    xml: "XML"
};
const DISPLAY_CONNECTOR_WORDS = new Set(["and", "by", "for", "in", "of", "to", "with"]);
const DIRECT_TOPIC_PATTERNS = [
    {
        pattern: /(?:compare|differentiate between|distinguish between)\s+(.+?)\s+(?:and|vs\.?)\s+(.+)/i,
        splitMatches: true,
        score: 4
    },
    {
        pattern: /(?:advantages?|disadvantages?|applications?|types?|features?|importance)\s+of\s+(.+)/i,
        score: 3.5
    },
    {
        pattern: /(?:what is|what are|define|explain|describe|discuss|elaborate on|write short notes? on|write a short note on|short notes? on|short note on|note on|state|mention|comment on|illustrate)\s+(.+)/i,
        score: 4
    },
    {
        pattern: /(?:draw|prepare|develop|write|implement)\s+(?:an?\s+)?(?:algorithm|flow ?chart|program)\s+(?:for|to)\s+(.+)/i,
        score: 1.5
    },
    {
        pattern: /(?:how does|how do)\s+(.+)/i,
        score: 3
    }
];

app.use(cors());
app.use(bodyParser.json({ limit: "2mb" }));
app.use(bodyParser.urlencoded({ extended: true }));
app.use(express.static(__dirname));

function getGroqUnavailableMessage(error) {
    const code = String(error?.code || "").toLowerCase();
    const status = Number(error?.status || 0);
    const message = String(error?.message || "").toLowerCase();

    if (code === "missing_groq_api_key" || message.includes("not set")) {
        return "GROQ_API_KEY is missing on the backend. Add it to .env, then restart the server.";
    }

    if (status === 401 || code === "invalid_api_key" || message.includes("invalid api key")) {
        return "The configured GROQ_API_KEY is invalid or revoked. Create a new Groq key, update .env, and restart the server.";
    }

    if (status === 429) {
        return "Groq is rate-limiting this app right now. Please wait a little and try again.";
    }

    if (status >= 400) {
        return `Groq returned HTTP ${status}. Check the backend console for details.`;
    }

    return "I could not reach the Groq API. Check your network and GROQ_API_KEY, then try again.";
}

function isGroqConnectionError(error) {
    if (error?.isGroqError) {
        return true;
    }

    const message = String(error?.message || error || "").toLowerCase();
    return (
        message.includes("groq_api") ||
        message.includes("fetch failed") ||
        message.includes("econnrefused") ||
        message.includes("connect") ||
        message.includes("network") ||
        message.includes("socket") ||
        message.includes("timed out") ||
        message.includes("groq api error") ||
        message.includes("api key")
    );
}

function extractJsonObject(rawContent) {
    const raw = String(rawContent || "").trim();
    const fenceMatch = raw.match(/```json\s*([\s\S]*?)```/i) || raw.match(/```([\s\S]*?)```/i);
    const candidate = fenceMatch ? fenceMatch[1].trim() : raw;

    try {
        return JSON.parse(candidate);
    } catch (error) {
        const firstBrace = candidate.indexOf("{");
        const lastBrace = candidate.lastIndexOf("}");
        if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
            return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
        }
        throw error;
    }
}

function collapseWhitespace(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
}

function stripHeaderFileMentions(value) {
    return String(value || "").replace(/\b[a-z0-9_]+\.(?:h|hpp)\b/gi, " ");
}

function singularizeToken(token) {
    if (token.endsWith("ies") && token.length > 4) {
        return `${token.slice(0, -3)}y`;
    }

    if (token.endsWith("sses") || token.endsWith("shes") || token.endsWith("ches") || token.endsWith("xes") || token.endsWith("zes")) {
        return token.slice(0, -2);
    }

    if (token.endsWith("sis") || token.endsWith("ics") || token.endsWith("ss")) {
        return token;
    }

    if (token.endsWith("s") && token.length > 4) {
        return token.slice(0, -1);
    }

    return token;
}

function formatTopicDisplay(words) {
    return words
        .map((word, index) => {
            if (ACRONYM_DISPLAY[word]) {
                return ACRONYM_DISPLAY[word];
            }

            if (index > 0 && ["and", "for", "in", "of", "to", "with"].includes(word)) {
                return word;
            }

            return word.charAt(0).toUpperCase() + word.slice(1);
        })
        .join(" ");
}

function cleanQuestionLine(line) {
    return collapseWhitespace(
        String(line || "")
            .replace(/^\s*(?:q(?:uestion)?\s*)?\d+\s*[.):-]?\s*/i, "")
            .replace(/^\s*(?:\(?[a-zivxlcdm0-9]+\)|[a-zivxlcdm0-9]+[.)])\s*/i, "")
            .replace(/^\s*[-*•]+\s*/, "")
            .replace(/\s*(?:\[\s*\d+\s*\]|\(\s*\d+\s*marks?\s*\)|\b\d+\s*(?:marks?|m)\b)\s*$/i, "")
    );
}

function isMetadataLine(line) {
    const value = collapseWhitespace(line);

    if (!value) {
        return true;
    }

    if (EXAM_METADATA_PATTERNS.some((pattern) => pattern.test(value))) {
        return true;
    }

    if (/^[\d\s./:-]+$/.test(value)) {
        return true;
    }

    if (/^[a-z0-9_]+\.(?:h|hpp|c|cpp|py|js|java)$/i.test(value)) {
        return true;
    }

    const words = value.split(/\s+/);
    return words.length <= 4 && !QUESTION_OPENERS.test(value) && !/[?]/.test(value);
}

function looksLikeQuestionStart(line) {
    const value = collapseWhitespace(line);

    return (
        /^\s*(?:q(?:uestion)?\s*)?\d+\s*[.):-]/i.test(value) ||
        /^\s*(?:\(?[a-zivxlcdm0-9]+\)|[a-zivxlcdm0-9]+[.)])\s+/.test(value) ||
        QUESTION_OPENERS.test(value)
    );
}

function addQuestion(questions, question) {
    const cleaned = collapseWhitespace(question).replace(/\s*[;:]+$/, "");

    if (!cleaned || isMetadataLine(cleaned) || cleaned.split(/\s+/).length < 3) {
        return;
    }

    questions.push(cleaned);
}

function splitPyqIntoQuestions(rawContent) {
    const raw = String(rawContent || "")
        .replace(/\r\n?/g, "\n")
        .replace(/\t+/g, " ")
        .replace(/\u00a0/g, " ");

    const lines = raw
        .split(/\n+/)
        .map((line) => collapseWhitespace(line))
        .filter(Boolean);

    const questions = [];
    let current = "";

    lines.forEach((line) => {
        if (isMetadataLine(line)) {
            return;
        }

        const cleaned = cleanQuestionLine(line);

        if (!cleaned) {
            return;
        }

        if (looksLikeQuestionStart(line) && current) {
            addQuestion(questions, current);
            current = cleaned;
        } else {
            current = current ? `${current} ${cleaned}` : cleaned;
        }

        if (/[?]$/.test(line)) {
            addQuestion(questions, current);
            current = "";
        }
    });

    addQuestion(questions, current);

    if (questions.length >= 2) {
        return questions;
    }

    const sentenceFallback = raw
        .replace(/\s+/g, " ")
        .split(/(?<=[?.])\s+(?=(?:q(?:uestion)?\s*\d+\s*[.):-]?\s*)?(?:what|define|explain|describe|discuss|compare|differentiate|write|state|list|mention|draw|prepare|develop|implement)\b)/i)
        .map((fragment) => cleanQuestionLine(fragment))
        .filter((fragment) => fragment && !isMetadataLine(fragment));

    if (sentenceFallback.length >= questions.length) {
        return sentenceFallback;
    }

    return questions.length ? questions : lines.map((line) => cleanQuestionLine(line)).filter(Boolean);
}

function cleanExtractedPhrase(value) {
    let phrase = collapseWhitespace(stripHeaderFileMentions(value))
        .replace(/[?.,;:]+$/g, "")
        .replace(/[?!].*$/g, "")
        .replace(/\b(?:with(?:out)? examples?|with neat diagram|with diagram|neat diagram|examples?)\b.*$/i, "")
        .replace(/\b(?:with an? example|its use|their use|its uses|their uses)\b.*$/i, "")
        .replace(/\b(?:using|in)\s+(?:c(?: programming| language)?|java|python|sql|dbms|os|oop|html|css|javascript)\b.*$/i, "")
        .replace(/\b(?:to find|to show|to print|to calculate|to demonstrate)\b.*$/i, "")
        .trim();

    if (phrase.split(/\s+/).length > 5) {
        phrase = phrase.replace(/\s+\b(?:with|using)\b\s+.*$/i, "").trim();
    }

    return phrase;
}

function expandTopicPieces(value) {
    const phrase = cleanExtractedPhrase(value);

    if (!phrase) {
        return [];
    }

    const splitPieces = phrase
        .split(/\s*,\s*|\s+(?:and|or)\s+/i)
        .map((piece) => cleanExtractedPhrase(piece))
        .filter(Boolean);

    if (splitPieces.length > 1 && splitPieces.every((piece) => piece.split(/\s+/).length <= 3)) {
        return splitPieces;
    }

    return [phrase];
}

function tokenizeTopicText(value) {
    return collapseWhitespace(stripHeaderFileMentions(value))
        .toLowerCase()
        .replace(/[^a-z0-9+#.\s-]+/g, " ")
        .split(/\s+/)
        .map((token) => token.replace(/^[^a-z0-9+#]+|[^a-z0-9+#]+$/g, ""))
        .filter(Boolean)
        .filter((token) => !/^\d+$/.test(token))
        .filter((token) => !TOPIC_STOPWORDS.has(token))
        .filter((token) => !/^[a-z0-9_]+\.(?:h|hpp|c|cpp|py|js|java)$/i.test(token))
        .filter((token) => token.length > 2 || ACRONYM_DISPLAY[token]);
}

function normalizeTopicName(rawName) {
    let value = collapseWhitespace(rawName)
        .replace(/\b(?:what is|what are|define|explain|describe|discuss|elaborate on|short notes? on|short note on|note on|state|mention|comment on)\b/gi, " ")
        .replace(/[?.,;:]+$/g, "")
        .trim();

    if (!value || /\b[a-z0-9_]+\.(?:h|hpp|c|cpp|py|js|java)\b/i.test(value)) {
        return "";
    }

    value = value
        .replace(/\bc programming\b/gi, " ")
        .replace(/\bc language\b/gi, " ")
        .replace(/\bcomputer fundamentals?\b/gi, " ")
        .replace(/\bproblem solving\b/gi, " ")
        .replace(/\bintroduction to\b/gi, " ")
        .replace(/\s+/g, " ")
        .trim();

    const words = value
        .toLowerCase()
        .split(/\s+/)
        .map((word) => word.replace(/^[^a-z0-9+#]+|[^a-z0-9+#]+$/g, ""))
        .filter(Boolean)
        .filter((word) => !/^\d+$/.test(word))
        .filter((word) => word.length > 1 || ACRONYM_DISPLAY[word])
        .filter((word) => !TOPIC_STOPWORDS.has(word) || DISPLAY_CONNECTOR_WORDS.has(word))
        .filter((word, index, allWords) => !(GENERIC_TOPIC_WORDS.has(word) && allWords.length === 1))
        .map((word) => (ACRONYM_DISPLAY[word] ? word : singularizeToken(word)));

    if (words.length === 2 && ["addition", "subtraction", "multiplication", "division"].includes(words[0]) && words[1] === "number") {
        words.pop();
    }

    if (!words.length) {
        return "";
    }

    return formatTopicDisplay(words);
}

function isMeaningfulTopicName(name) {
    const value = collapseWhitespace(name).toLowerCase();

    if (!value) {
        return false;
    }

    if (/^[a-z0-9_]+\.(?:h|hpp|c|cpp|py|js|java)$/i.test(value)) {
        return false;
    }

    if (/^(?:c programming|c language|computer fundamental|computer fundamentals|problem solving|programming|subject|topic|topics|question|questions|paper)$/i.test(value)) {
        return false;
    }

    if (/^(?:algorithm|flowchart|diagram|syntax|program|marks?)$/i.test(value)) {
        return false;
    }

    if (/^(?:addition|subtraction|multiplication|division)(?: of)?(?: number| numbers)?$/i.test(value)) {
        return false;
    }

    const words = value.split(/\s+/);
    if (words.length === 1 && GENERIC_TOPIC_WORDS.has(words[0])) {
        return false;
    }

    return words.some((word) => !TOPIC_STOPWORDS.has(word));
}

function sanitizeQuestionPreview(question) {
    const preview = collapseWhitespace(question);
    return preview.length > 110 ? `${preview.slice(0, 109).trim()}...` : preview;
}

function extractDirectTopicCandidates(question) {
    const candidates = [];
    const clauses = stripHeaderFileMentions(question)
        .split(/(?<=[?!])\s+|(?<=\.)\s+/)
        .map((clause) => collapseWhitespace(clause))
        .filter(Boolean);

    clauses.forEach((clause) => {
        DIRECT_TOPIC_PATTERNS.forEach(({ pattern, splitMatches = false, score = 4 }) => {
            const match = clause.match(pattern);

            if (!match) {
                return;
            }

            const pieces = splitMatches ? match.slice(1) : [match[1]];
            pieces.forEach((piece) => {
                expandTopicPieces(piece).forEach((candidate) => candidates.push({ name: candidate, score }));
            });
        });
    });

    return candidates;
}

function extractFragmentCandidates(question) {
    return stripHeaderFileMentions(question)
        .replace(/[?.,;:()[\]{}]/g, " ")
        .split(/\b(?:what|is|are|the|a|an|explain|define|describe|discuss|compare|differentiate|between|and|or|write|short|note|notes|using|with|for|to|of|in|on|state|mention|give|draw|prepare|develop|illustrate|implement|list|show|find|calculate|print|program|algorithm|flowchart|how|does|do|why)\b/gi)
        .map((fragment) => collapseWhitespace(fragment))
        .filter((fragment) => fragment && fragment.split(/\s+/).length <= 4)
        .flatMap((fragment) => expandTopicPieces(fragment));
}

function extractQuestionTopicCandidates(question) {
    const candidates = new Map();

    function addCandidate(rawName, score) {
        const name = normalizeTopicName(rawName);

        if (!isMeaningfulTopicName(name)) {
            return;
        }

        const adjustedScore = score - Math.max(0, name.split(/\s+/).length - 3) * 0.75;
        const existing = candidates.get(name);
        if (!existing || adjustedScore > existing.score) {
            candidates.set(name, { name, score: adjustedScore });
        }
    }

    extractDirectTopicCandidates(question).forEach((candidate) => addCandidate(candidate.name, candidate.score));
    extractFragmentCandidates(question).forEach((candidate) => addCandidate(candidate, 2));

    if (!candidates.size) {
        tokenizeTopicText(question).slice(0, 3).forEach((token) => addCandidate(token, 1));
    }

    return Array.from(candidates.values())
        .sort((left, right) => right.score - left.score || right.name.split(/\s+/).length - left.name.split(/\s+/).length || left.name.localeCompare(right.name))
        .slice(0, 2);
}

function buildLocalTopicSummary(questions) {
    const topicMap = new Map();

    questions.forEach((question) => {
        const seen = new Set();
        const candidates = extractQuestionTopicCandidates(question);

        candidates.forEach(({ name, score }) => {
            if (seen.has(name)) {
                return;
            }

            seen.add(name);

            const entry = topicMap.get(name) || {
                name,
                count: 0,
                score: 0,
                examples: []
            };

            entry.count += 1;
            entry.score += score;

            if (entry.examples.length < 2) {
                entry.examples.push(sanitizeQuestionPreview(question));
            }

            topicMap.set(name, entry);
        });
    });

    return Array.from(topicMap.values())
        .sort((left, right) => right.count - left.count || right.score - left.score || left.name.localeCompare(right.name))
        .filter((topic) => topic.count > 1 || topic.name.split(/\s+/).length <= 3)
        .slice(0, 10)
        .map(({ name, count, examples }) => ({
            name,
            count,
            example: examples[0] || ""
        }));
}

function questionMatchesTopic(question, topicName) {
    const topicTokens = tokenizeTopicText(topicName);

    if (!topicTokens.length) {
        return false;
    }

    const normalizedQuestion = collapseWhitespace(stripHeaderFileMentions(question)).toLowerCase();
    const normalizedTopic = collapseWhitespace(topicName).toLowerCase();

    if (normalizedTopic && normalizedQuestion.includes(normalizedTopic)) {
        return true;
    }

    const questionTokens = new Set(tokenizeTopicText(question));
    const overlap = topicTokens.filter((token) => questionTokens.has(token)).length;

    return overlap >= Math.max(1, Math.ceil(topicTokens.length * 0.6));
}

function findTopicMatches(topicName, questions) {
    return questions.filter((question) => questionMatchesTopic(question, topicName));
}

function extractQuestionMarks(question) {
    const marks = [...String(question || "").matchAll(/(\d+)\s*(?:marks?|m)\b/gi)]
        .map((match) => Number(match[1]))
        .filter(Number.isFinite);

    return marks.length ? Math.max(...marks) : 0;
}

function getQuestionStyle(question) {
    const value = String(question || "").toLowerCase();

    if (/\b(compare|differentiate|distinguish)\b/.test(value)) {
        return {
            label: "comparison-style answer",
            bonus: 2.2,
            tip: "Prepare side-by-side differences, definitions, and at least one example."
        };
    }

    if (/\b(explain|describe|discuss|elaborate|justify)\b/.test(value)) {
        return {
            label: "long-form theory answer",
            bonus: 1.8,
            tip: "Prepare a stepwise explanation with key points in order."
        };
    }

    if (/\b(draw|illustrate|diagram)\b/.test(value)) {
        return {
            label: "diagram-driven answer",
            bonus: 1.6,
            tip: "Revise neat diagrams and the labels that usually carry marks."
        };
    }

    if (/\b(program|algorithm|flow\s*chart|solve|calculate|implement)\b/.test(value)) {
        return {
            label: "problem-solving answer",
            bonus: 1.5,
            tip: "Practice the full procedure, not just the final result."
        };
    }

    if (/\b(define|state|list|mention)\b/.test(value)) {
        return {
            label: "short-answer style",
            bonus: 1,
            tip: "Keep one-line definitions and crisp distinctions ready."
        };
    }

    return {
        label: "standard answer",
        bonus: 1.2,
        tip: "Prepare a concise answer with one example."
    };
}

function buildPriorityQuestions(questions, topics) {
    return questions
        .map((question) => {
            const matchedTopics = topics.filter((topic) => questionMatchesTopic(question, topic.name)).slice(0, 3);
            const repeatedTopics = matchedTopics.filter((topic) => topic.count >= 2);
            const marks = extractQuestionMarks(question);
            const style = getQuestionStyle(question);
            const frequencyScore = matchedTopics.reduce((sum, topic) => sum + topic.count, 0);
            const marksScore = marks ? Math.min(3, marks / 4) : 0;
            const score = Number((frequencyScore * 2 + (repeatedTopics.length * 1.5) + marksScore + style.bonus).toFixed(1));

            const reasonParts = [];
            if (repeatedTopics.length) {
                reasonParts.push(`Touches repeated topics: ${repeatedTopics.map((topic) => `${topic.name} (${topic.count})`).join(", ")}.`);
            } else if (matchedTopics.length) {
                reasonParts.push(`Matches syllabus-style topic coverage such as ${matchedTopics.map((topic) => topic.name).join(", ")}.`);
            }

            if (marks) {
                reasonParts.push(`${marks} marks are explicitly mentioned in the paper text.`);
            }

            reasonParts.push(style.tip);

            return {
                question: sanitizeQuestionPreview(question),
                score,
                priority: score >= 8 ? "high" : score >= 5 ? "medium" : "review",
                topics: matchedTopics.map((topic) => topic.name),
                reason: reasonParts.join(" "),
                style: style.label
            };
        })
        .sort((left, right) => right.score - left.score || left.question.localeCompare(right.question))
        .slice(0, Math.min(5, questions.length));
}

function buildExamFocusSummary(topics, priorityQuestions, syllabusMatches) {
    const repeatedTopics = topics.filter((topic) => topic.count >= 2).slice(0, 4);
    const mustFocusTopics = repeatedTopics.map((topic) => topic.name);
    const startWithQuestions = priorityQuestions.slice(0, 3).map((item) => item.question);
    const tips = [];

    if (mustFocusTopics.length) {
        tips.push(`Start with ${mustFocusTopics.join(", ")} because ${mustFocusTopics.length === 1 ? "it repeats" : "they repeat"} across the PYQs.`);
    }

    const comparisonHeavy = priorityQuestions.some((item) => item.style === "comparison-style answer");
    const diagramHeavy = priorityQuestions.some((item) => item.style === "diagram-driven answer");

    if (comparisonHeavy) {
        tips.push("Keep comparison tables ready because the paper includes direct differentiate or compare questions.");
    }

    if (diagramHeavy) {
        tips.push("Revise neat labeled diagrams because at least one high-priority question expects them.");
    }

    if (syllabusMatches.length) {
        tips.push(`The question set is closest to ${syllabusMatches.map((subject) => subject.title).join(", ")} in the first-year syllabus.`);
    }

    if (!tips.length) {
        tips.push("Finish repeated concepts first, then revise one-off questions that still map to core units.");
    }

    return {
        mustFocusTopics,
        startWithQuestions,
        tips
    };
}

function enrichTopics(topics, questions) {
    return topics
        .map((topic) => {
            const name = normalizeTopicName(topic?.name || "");

            if (!isMeaningfulTopicName(name)) {
                return null;
            }

            const matches = findTopicMatches(name, questions);
            const count = matches.length ? matches.length : Math.max(1, Number(topic?.count || 0));
            const example = collapseWhitespace(topic?.example || "") || sanitizeQuestionPreview(matches[0] || "");

            return {
                name,
                count,
                example
            };
        })
        .filter(Boolean);
}

function mergeTopicLists(...lists) {
    const merged = new Map();

    lists.flat().forEach((topic) => {
        const existing = merged.get(topic.name) || {
            name: topic.name,
            count: 0,
            example: "",
            score: 0,
            sources: 0
        };

        existing.count = Math.max(existing.count, Number(topic.count || 0));
        existing.score += Number(topic.count || 0);
        existing.sources += 1;

        if (topic.example && !existing.example) {
            existing.example = topic.example;
        }

        merged.set(topic.name, existing);
    });

    return Array.from(merged.values())
        .sort((left, right) => right.count - left.count || right.sources - left.sources || right.score - left.score || left.name.localeCompare(right.name))
        .slice(0, 8)
        .map(({ name, count, example }) => ({
            name,
            count,
            example
        }));
}

function isLowQualityTopicSet(topics, questionCount) {
    if (!topics.length) {
        return true;
    }

    if (questionCount >= 4 && topics.length < 3) {
        return true;
    }

    if (questionCount >= 5 && !topics.some((topic) => topic.count >= 2)) {
        return true;
    }

    return false;
}

function normalizeTopics(payload) {
    const topics = Array.isArray(payload?.topics) ? payload.topics : [];

    return topics
        .map((topic) => ({
            name: normalizeTopicName(topic?.name || topic?.topic || ""),
            count: Number(topic?.count || 0)
        }))
        .filter((topic) => isMeaningfulTopicName(topic.name) && Number.isFinite(topic.count))
        .slice(0, 10);
}

function chooseFinalTopics({ localTopics, modelTopics, questions }) {
    const enrichedLocalTopics = enrichTopics(localTopics, questions);
    const enrichedModelTopics = enrichTopics(modelTopics, questions);
    const mergedTopics = mergeTopicLists(enrichedLocalTopics, enrichedModelTopics);

    if (isLowQualityTopicSet(mergedTopics, questions.length)) {
        return enrichedLocalTopics.slice(0, 8);
    }

    return mergedTopics;
}

function normalizeVivaQuestions(payload, limit = 6) {
    let questions;
    
    if (Array.isArray(payload)) {
        questions = payload;
    } else if (Array.isArray(payload?.questions)) {
        questions = payload.questions;
    } else {
        questions = [];
    }

    return questions
        .map((question) => {
            if (typeof question === "string") {
                return {
                    question: String(question || "").trim(),
                    answer: ""
                };
            }

            return {
                question: String(question?.question || question?.q || "").trim(),
                answer: String(question?.answer || question?.expectedAnswer || question?.points || "").trim()
            };
        })
        .filter((question) => question.question)
        .slice(0, limit);
}

async function chatWithGroq({ messages, format = null, options = {} }) {
    if (!GROQ_API_KEY) {
        const error = new Error("GROQ_API_KEY is not set.");
        error.code = "missing_groq_api_key";
        error.isGroqError = true;
        throw error;
    }

    const requestBody = {
        model: GROQ_MODEL,
        messages,
        temperature: options.temperature || 0.2
    };

    if (format === "json") {
        requestBody.response_format = { type: "json_object" };
    }

    let response;
    try {
        response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
            method: "POST",
            headers: {
                "Authorization": `Bearer ${GROQ_API_KEY}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify(requestBody)
        });
    } catch (fetchError) {
        fetchError.isGroqError = true;
        throw fetchError;
    }

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        const error = new Error(data.error?.message || `Groq API error (${response.status})`);
        error.status = response.status;
        error.code = data.error?.code || data.error?.type || "groq_api_error";
        error.isGroqError = true;
        console.error("Groq API error:", {
            status: error.status,
            code: error.code,
            message: error.message
        });
        throw error;
    }

    return data.choices?.[0]?.message?.content || "";
}

app.post("/api/analyze-pyq", async (req, res) => {
    const questions = String(req.body?.questions || "").trim();

    if (!questions) {
        return res.status(400).json({ topics: [], message: "Please provide question text to analyze." });
    }

    if (pyqCache.has(questions)) {
        return res.json({
            ...pyqCache.get(questions),
            cached: true
        });
    }

    const questionItems = splitPyqIntoQuestions(questions);
    const questionPool = questionItems.length ? questionItems : [questions];
    const localTopics = buildLocalTopicSummary(questionPool);
    const syllabusMatches = findRelevantSyllabusSubjects(questionPool.join(" "), 2)
        .map((subject) => ({
            title: subject.title,
            code: subject.code,
            semester: subject.semester
        }));
    const basePayload = {
        questionCount: questionPool.length || 1,
        likelySubjects: syllabusMatches
    };

    try {
        const questionList = questionItems.length
            ? questionItems.map((question, index) => `${index + 1}. ${question}`).join("\n")
            : questions;
        const hintList = localTopics.length
            ? localTopics.slice(0, 6).map((topic) => topic.name).join(", ")
            : "none";

        const content = await chatWithGroq({
            messages: [
                {
                    role: "system",
                    content: 'You are an exam-paper analyst. Work only from the provided question list. Return 4 to 8 concept-level topics. Ignore course titles, years, marks, section headers, header files like stdio.h, and generic labels such as programming, program, algorithm, flowchart, syntax, or examples. Merge singular/plural and very close duplicates. Each count must equal the number of distinct questions where that concept is central. Topic names must be short and specific, such as "Pointers", "Recursion", "Linked Lists", or "Normalization". Return ONLY valid JSON in this shape: {"topics":[{"name":"Pointers","count":3}]}.'
                },
                {
                    role: "user",
                    content: `Questions:\n${questionList}\n\nCandidate topic hints from local cleanup:\n${hintList}`
                }
            ],
            format: "json",
            options: { temperature: 0.1 }
        });

        const parsed = extractJsonObject(content);
        const modelTopics = normalizeTopics(parsed);
        const finalTopics = chooseFinalTopics({
            localTopics,
            modelTopics,
            questions: questionPool
        });
        const priorityQuestions = buildPriorityQuestions(questionPool, finalTopics);
        const focusSummary = buildExamFocusSummary(finalTopics, priorityQuestions, syllabusMatches);
        const analysisMode = modelTopics.length ? "hybrid" : "local-cleanup";
        const result = {
            ...basePayload,
            topics: finalTopics,
            priorityQuestions,
            focusSummary,
            analysisMode
        };

        pyqCache.set(questions, result);

        return res.json({
            ...result,
            cached: false
        });
    } catch (error) {
        if (localTopics.length) {
            const fallbackTopics = localTopics.slice(0, 8);
            const priorityQuestions = buildPriorityQuestions(questionPool, fallbackTopics);
            const focusSummary = buildExamFocusSummary(fallbackTopics, priorityQuestions, syllabusMatches);

            if (isGroqConnectionError(error)) {
                return res.json({
                    ...basePayload,
                    topics: fallbackTopics,
                    priorityQuestions,
                    focusSummary,
                    analysisMode: "local-fallback",
                    fallback: true,
                    cached: false,
                    message: getGroqUnavailableMessage(error)
                });
            }

            return res.json({
                ...basePayload,
                topics: fallbackTopics,
                priorityQuestions,
                focusSummary,
                analysisMode: "local-fallback",
                fallback: true,
                cached: false,
                    message: "The AI response was noisy, so a deterministic local cleanup summary was used instead."
            });
        }

        if (isGroqConnectionError(error)) {
            return res.status(503).json({
                topics: [],
                fallback: true,
                message: getGroqUnavailableMessage(error)
            });
        }

        return res.status(500).json({
            topics: [],
            message: "The AI backend responded, but the output could not be converted into a useful topic summary."
        });
    }
});

app.get("/api/syllabus", (req, res) => {
    return res.json(FIRST_YEAR_SYLLABUS);
});

app.post("/api/generate-viva", async (req, res) => {
    const subject = String(req.body?.subject || "").trim();
    const topic = String(req.body?.topic || "").trim();

    if (!subject || !topic) {
        return res.status(400).json({ questions: [], message: "Please provide both subject and topic." });
    }

    const subjectEntry = findSyllabusSubject(subject);
    const syllabusContext = buildSyllabusContext(subjectEntry, topic);

    try {
        const content = await chatWithGroq({
            messages: [
                {
                    role: "system",
                    content: `You are a first-year engineering viva coach. RULES: 1) Stay STRICTLY inside the supplied syllabus scope for the subject "${subjectEntry?.title || subject}". 2) Generate exactly 6 viva questions with short expected answers specific to the topic "${topic}". 3) Questions must be oral-exam friendly, varied in difficulty (2 easy, 2 medium, 2 hard), and directly tied to the selected topic. 4) Do NOT generate generic programming questions. Every question must reference concepts from the specific subject and topic. 5) Return ONLY valid JSON in this shape: {"questions":[{"question":"...","answer":"..."}]}.`
                },
                {
                    role: "user",
                    content: [
                        `Requested subject: ${subjectEntry?.title || subject}`,
                        `Requested topic: ${topic}`,
                        syllabusContext ? `Syllabus context:\n${syllabusContext}` : "No syllabus context was matched exactly. Stay as close as possible to the named subject and topic."
                    ].join("\n\n")
                }
            ],
            format: "json",
            options: { temperature: 0.5 }
        });

        let questionsList = [];

        try {
            const parsed = extractJsonObject(content);
            questionsList = normalizeVivaQuestions(parsed, 6);
        } catch (jsonError) {
            const rawPairs = [...content.matchAll(/"question"\s*:\s*"([^"]+)"/gi)];
            const rawAnswers = [...content.matchAll(/"answer"\s*:\s*"([^"]+)"/gi)];
            if (rawPairs.length) {
                questionsList = rawPairs.slice(0, 6).map((match, i) => ({
                    question: match[1].trim(),
                    answer: (rawAnswers[i] && rawAnswers[i][1] || "").trim()
                })).filter(q => q.question);
            }
        }

        if (!questionsList.length) {
            const lines = content.split(/\n/).map(l => l.trim()).filter(Boolean);
            const numbered = lines
                .filter(l => /^\d+[.)]\s+/.test(l))
                .map(l => l.replace(/^\d+[.)]\s+/, "").trim())
                .filter(Boolean)
                .slice(0, 6);
            if (numbered.length) {
                questionsList = numbered.map(q => ({ question: q, answer: "" }));
            }
        }

        if (!questionsList.length) {
            return res.status(500).json({
                questions: [],
                message: "The AI backend responded, but no usable viva questions could be extracted. Please try again."
            });
        }

        // Return first 3, cache the rest in vivaPool for instant "Next Question"
        const returnQuestions = questionsList.slice(0, 3);
        const poolQuestions = questionsList.slice(3);
        const poolKey = getVivaPoolKey(subjectEntry?.title || subject, topic);

        if (poolQuestions.length) {
            const existing = vivaPool.get(poolKey) || [];
            vivaPool.set(poolKey, [...existing, ...poolQuestions]);
        }

        return res.json({
            subject: subjectEntry?.title || subject,
            topic,
            code: subjectEntry?.code || "",
            semester: subjectEntry?.semester || null,
            questions: returnQuestions
        });
    } catch (error) {
        if (isGroqConnectionError(error)) {
            return res.status(503).json({
                questions: [],
                fallback: true,
                message: getGroqUnavailableMessage(error)
            });
        }

        return res.status(500).json({
            questions: [],
            message: "The AI backend responded, but the viva question format was not valid JSON."
        });
    }
});

app.post("/api/viva-next", async (req, res) => {
    const subject = String(req.body?.subject || "").trim();
    const topic = String(req.body?.topic || "").trim();
    const currentQuestion = String(req.body?.currentQuestion || "").trim();

    if (!subject || !topic) {
        return res.status(400).json({ question: null, message: "Subject and topic are required." });
    }

    const poolKey = getVivaPoolKey(subject, topic);
    const pool = vivaPool.get(poolKey) || [];

    // Try to serve from pool (find a different question than the current one)
    const idx = pool.findIndex(q => q.question !== currentQuestion);
    if (idx !== -1) {
        const question = pool.splice(idx, 1)[0];
        vivaPool.set(poolKey, pool);

        // If pool is getting low, trigger background refill
        if (pool.length < 2) {
            const subjectEntry = findSyllabusSubject(subject);
            const syllabusContext = buildSyllabusContext(subjectEntry, topic);
            setImmediate(async () => {
                try {
                    const content = await chatWithGroq({
                        messages: [
                            {
                                role: "system",
                                content: `You are a first-year engineering viva coach. Generate exactly 4 NEW viva questions with short answers for subject "${subject}" topic "${topic}". Stay inside the syllabus scope. Return ONLY valid JSON: {"questions":[{"question":"...","answer":"..."}]}.`
                            },
                            {
                                role: "user",
                                content: syllabusContext || `Subject: ${subject}, Topic: ${topic}`
                            }
                        ],
                        format: "json",
                        options: { temperature: 0.6 }
                    });
                    const parsed = extractJsonObject(content);
                    const newQuestions = normalizeVivaQuestions(parsed, 4);
                    if (newQuestions.length) {
                        const existing = vivaPool.get(poolKey) || [];
                        vivaPool.set(poolKey, [...existing, ...newQuestions]);
                    }
                } catch (e) { /* silent background refill failure */ }
            });
        }

        return res.json({ question, fromPool: true });
    }

    // Pool empty — generate fresh
    const subjectEntry = findSyllabusSubject(subject);
    const syllabusContext = buildSyllabusContext(subjectEntry, topic);

    try {
        const content = await chatWithGroq({
            messages: [
                {
                    role: "system",
                    content: `You are a first-year engineering viva coach. Generate exactly 3 NEW viva questions with short answers for subject "${subject}" topic "${topic}". Questions must be different from: "${currentQuestion}". Stay inside the syllabus scope. Return ONLY valid JSON: {"questions":[{"question":"...","answer":"..."}]}.`
                },
                {
                    role: "user",
                    content: syllabusContext || `Subject: ${subject}, Topic: ${topic}`
                }
            ],
            format: "json",
            options: { temperature: 0.6 }
        });

        const parsed = extractJsonObject(content);
        const newQuestions = normalizeVivaQuestions(parsed);
        const pick = newQuestions.find(q => q.question !== currentQuestion) || newQuestions[0];

        if (!pick) {
            return res.status(500).json({ question: null, message: "Could not generate a new question. Try again." });
        }

        // Cache the extras
        const extras = newQuestions.filter(q => q !== pick);
        if (extras.length) {
            const existing = vivaPool.get(poolKey) || [];
            vivaPool.set(poolKey, [...existing, ...extras]);
        }

        return res.json({ question: pick, fromPool: false });
    } catch (error) {
        if (isGroqConnectionError(error)) {
            return res.status(503).json({ question: null, message: getGroqUnavailableMessage(error) });
        }
        return res.status(500).json({ question: null, message: "Could not generate a replacement question." });
    }
});

app.post("/api/smart-ask", async (req, res) => {
    const question = String(req.body?.question || "").trim();

    if (!question) {
        return res.status(400).type("text/plain").send("Please enter a question for the AI tutor.");
    }

    try {
        const matchedSubjects = findRelevantSyllabusSubjects(question, 3);
        const syllabusContext = matchedSubjects.length
            ? matchedSubjects.map((subject) => buildSyllabusContext(subject)).join("\n\n")
            : "";
        const answer = await chatWithGroq({
            messages: [
                {
                    role: "system",
                    content: "You are a friendly, expert first-year engineering tutor who covers ALL subjects in the curriculum (not just C programming). RULES: 1) First identify which SUBJECT and UNIT the question belongs to (e.g., 'This relates to Engineering Mathematics - Unit 3: Integral Calculus'). 2) Give a structured, exam-focused answer with key definitions, bullet points for important concepts, and a brief example. 3) Do NOT default to C programming unless the question explicitly asks about C. If the question is about data structures, algorithms, physics, math, chemistry, or any other subject, answer in that context. 4) Keep answers concise but thorough enough for viva/exam preparation. 5) End with one follow-up question the student should also revise."
                },
                {
                    role: "user",
                    content: syllabusContext
                        ? `Student question: ${question}\n\nIMPORTANT: Identify the exact subject and unit this belongs to, then answer within that context. Do not assume C programming unless explicitly asked.\n\nRelevant syllabus context:\n${syllabusContext}`
                        : `Student question: ${question}\n\nNo exact syllabus match found. Identify the most likely first-year subject this relates to and answer in that context. Do not default to C programming.`
                }
            ],
            options: { temperature: 0.4 }
        });

        return res.type("text/plain").send(answer.trim() || "I could not generate an answer right now.");
    } catch (error) {
        if (isGroqConnectionError(error)) {
            return res.status(503).type("text/plain").send(getGroqUnavailableMessage(error));
        }

        return res.status(500).type("text/plain").send("The AI backend returned an unexpected response. Please try again.");
    }
});

app.get("/", (req, res) => {
    res.sendFile(path.join(__dirname, "index.html"));
});

if (require.main === module) {
    app.listen(PORT, () => {
        console.log(`Server running on http://localhost:${PORT}`);
        console.log(`Using Groq API URL`);
        console.log(`Using model: ${GROQ_MODEL}`);
        if (!GROQ_API_KEY) {
            console.warn("GROQ_API_KEY is not set. AI tools will return a configuration error until .env is updated.");
        }
    });
}

module.exports = {
    app,
    buildLocalTopicSummary,
    chooseFinalTopics,
    normalizeTopicName,
    splitPyqIntoQuestions
};
