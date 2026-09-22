const API_BASE = "/api";
const storageKeys = {
    attendance: "anish_portfolio_attendance",
    attendanceFutureMiss: "anish_portfolio_attendance_future_miss",
    pyq: "anish_portfolio_pyq",
    vivaSubject: "anish_portfolio_viva_subject",
    vivaTopic: "anish_portfolio_viva_topic"
};

let syllabusCatalog = [];

const currentVivaState = {
    subject: "",
    topic: "",
    questions: [],
    code: "",
    semester: ""
};

function getSyllabusSubjectEntry(subjectTitle) {
    return syllabusCatalog.find((subject) => subject.title === subjectTitle) || null;
}

function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (character) => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        "\"": "&quot;",
        "'": "&#39;"
    }[character]));
}

function getPanel(title, body, tone = "success") {
    return {
        title,
        body,
        tone
    };
}

function renderPanel(element, { title, body, tone = "success" }) {
    element.hidden = false;
    element.className = `result-panel ${tone}`;
    element.innerHTML = `<div class="result-title">${escapeHtml(title)}</div>${body}`;
}

function renderLoading(element, message) {
    element.hidden = false;
    element.className = "result-panel loading";
    element.innerHTML = `<span class="spinner" aria-hidden="true"></span><span>${escapeHtml(message)}</span>`;
}

function clearPanel(element) {
    element.hidden = true;
    element.className = "result-panel";
    element.innerHTML = "";
}

async function postJson(url, payload, expectText = false) {
    const response = await fetch(url, {
        method: "POST",
        headers: {
            "Content-Type": "application/json"
        },
        body: JSON.stringify(payload)
    });

    if (expectText) {
        const text = await response.text();
        if (!response.ok) {
            throw new Error(text || "Request failed.");
        }
        return text;
    }

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        throw new Error(data.message || "Request failed.");
    }
    return data;
}

async function getJson(url) {
    const response = await fetch(url);
    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
        throw new Error(data.message || "Request failed.");
    }

    return data;
}

async function loadSyllabusCatalog() {
    if (Array.isArray(window.FIRST_YEAR_SYLLABUS?.subjects) && window.FIRST_YEAR_SYLLABUS.subjects.length) {
        syllabusCatalog = window.FIRST_YEAR_SYLLABUS.subjects;
        return;
    }

    try {
        const data = await getJson(`${API_BASE}/syllabus`);
        syllabusCatalog = Array.isArray(data.subjects) ? data.subjects : [];
    }
    catch (error) {
        try {
            const data = await getJson("./first-year-syllabus.json");
            syllabusCatalog = Array.isArray(data.subjects) ? data.subjects : [];
        } catch (fallbackError) {
            syllabusCatalog = Array.isArray(window.FIRST_YEAR_SYLLABUS?.subjects)
                ? window.FIRST_YEAR_SYLLABUS.subjects
                : [];
        }
    }
}

function initNavigation() {
    const navShell = document.querySelector(".nav-shell");
    const navToggle = document.querySelector(".nav-toggle");
    const navLinks = document.querySelectorAll(".nav-links a");

    navToggle.addEventListener("click", () => {
        const open = navShell.classList.toggle("open");
        navToggle.setAttribute("aria-expanded", String(open));
    });

    navLinks.forEach((link) => {
        link.addEventListener("click", () => {
            navShell.classList.remove("open");
            navToggle.setAttribute("aria-expanded", "false");
        });
    });
}

function initReveals() {
    const elements = document.querySelectorAll(".reveal");

    if (!("IntersectionObserver" in window)) {
        elements.forEach((element) => element.classList.add("visible"));
        return;
    }

    const observer = new IntersectionObserver((entries, instance) => {
        entries.forEach((entry) => {
            if (!entry.isIntersecting) {
                return;
            }
            entry.target.classList.add("visible");
            instance.unobserve(entry.target);
        });
    }, { threshold: 0.12 });

    elements.forEach((element) => observer.observe(element));
}

function initAttendanceTool() {
    const attendanceInput = document.getElementById("attendanceInput");
    const attendanceFutureMiss = document.getElementById("attendanceFutureMiss");
    const attendanceAnalyze = document.getElementById("attendanceAnalyze");
    const attendanceReset = document.getElementById("attendanceReset");
    const attendanceResult = document.getElementById("attendanceResult");
    const targetPercentage = 75;

    attendanceInput.value = localStorage.getItem(storageKeys.attendance) || "";
    attendanceFutureMiss.value = localStorage.getItem(storageKeys.attendanceFutureMiss) || "";

    attendanceInput.addEventListener("input", () => {
        localStorage.setItem(storageKeys.attendance, attendanceInput.value);
    });

    attendanceFutureMiss.addEventListener("input", () => {
        localStorage.setItem(storageKeys.attendanceFutureMiss, attendanceFutureMiss.value);
    });

    function parseAttendance(text) {
        const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
        const entries = [];
        const invalidLines = [];
        const skippedLines = [];

        lines.forEach((line, index) => {
            const matches = [...line.matchAll(/(\d+)\s*\/\s*(\d+)/g)];

            if (!matches.length) {
                skippedLines.push(index + 1);
                return;
            }

            matches.forEach((match) => {
                const attended = Number(match[1]);
                const total = Number(match[2]);

                if (!Number.isFinite(attended) || !Number.isFinite(total) || attended > total) {
                    invalidLines.push(index + 1);
                    return;
                }

                entries.push({ attended, total });
            });
        });

        return {
            entries,
            invalidLines: [...new Set(invalidLines)],
            skippedLines
        };
    }

    function getAttendanceSummary(attended, total) {
        const percentage = (attended / total) * 100;
        const safeBunks = Math.max(0, Math.floor(((100 * attended) - (targetPercentage * total)) / targetPercentage));
        const recoveryClasses = Math.max(0, Math.ceil(((targetPercentage * total) - (100 * attended)) / (100 - targetPercentage)));

        return {
            percentage,
            safeBunks,
            recoveryClasses
        };
    }

    attendanceAnalyze.addEventListener("click", () => {
        const rawText = attendanceInput.value.trim();
        const plannedMisses = Number(attendanceFutureMiss.value || 0);
        const futureMisses = Number.isFinite(plannedMisses) && plannedMisses > 0 ? plannedMisses : 0;

        if (!rawText) {
            renderPanel(attendanceResult, getPanel(
                "Need attendance data",
                "<p>Paste entries like <strong>CFT - 11/19</strong> or <strong>MC - 10/13</strong> first.</p>",
                "error"
            ));
            return;
        }

        const { entries, invalidLines, skippedLines } = parseAttendance(rawText);

        if (invalidLines.length) {
            renderPanel(attendanceResult, getPanel(
                "Please fix invalid entries",
                `<p>Some lines contain impossible values.</p><p class="result-meta">Check line${invalidLines.length > 1 ? "s" : ""}: <strong>${invalidLines.join(", ")}</strong>.</p>`,
                "error"
            ));
            return;
        }

        if (!entries.length) {
            renderPanel(attendanceResult, getPanel(
                "No valid attendance ratios found",
                "<p>I could not find any <strong>attended/total</strong> pairs in the pasted text.</p>",
                "error"
            ));
            return;
        }

        const totals = entries.reduce((sum, entry) => {
            sum.attended += entry.attended;
            sum.total += entry.total;
            return sum;
        }, { attended: 0, total: 0 });

        if (totals.total === 0) {
            renderPanel(attendanceResult, getPanel(
                "No classes held yet",
                "<p>Your total lectures amount to 0. Add some attendance where the total classes are greater than 0 to calculate percentages.</p>",
                "warning"
            ));
            return;
        }

        const currentSummary = getAttendanceSummary(totals.attended, totals.total);
        const projectedSummary = futureMisses
            ? getAttendanceSummary(totals.attended, totals.total + futureMisses)
            : null;
        const skippedNote = skippedLines.length
            ? `<p class="result-meta">Skipped line${skippedLines.length > 1 ? "s" : ""} ${skippedLines.join(", ")} because no ratio was found there.</p>`
            : "";
        const futureMissMarkup = projectedSummary
            ? `
                <div class="scenario-box">
                    <strong>After ${futureMisses} planned ${futureMisses === 1 ? "bunk" : "bunks"}</strong>
                    <p>Projected attendance: <strong>${projectedSummary.percentage.toFixed(2)}%</strong>.</p>
                    ${
                        projectedSummary.percentage >= targetPercentage
                            ? `<p>You would still have <strong>${projectedSummary.safeBunks}</strong> safe bunk${projectedSummary.safeBunks === 1 ? "" : "s"} left after that.</p>`
                            : `<p>You would need to attend <strong>${projectedSummary.recoveryClasses}</strong> consecutive lecture${projectedSummary.recoveryClasses === 1 ? "" : "s"} to recover to ${targetPercentage}%.</p>`
                    }
                </div>
            `
            : "";
        const formulaNote = `<p class="result-meta">Recovery is based on <strong>(attended + x) / (total + x) >= ${targetPercentage}%</strong>, so each recovery class increases both attended and total by 1.</p>`;

        if (currentSummary.percentage >= targetPercentage) {
            renderPanel(attendanceResult, getPanel(
                "Attendance summary",
                `
                    <p><strong>${totals.attended}</strong> attended out of <strong>${totals.total}</strong> lectures.</p>
                    <p>Current attendance: <strong>${currentSummary.percentage.toFixed(2)}%</strong>.</p>
                    <p>You can bunk <strong>${currentSummary.safeBunks}</strong> class${currentSummary.safeBunks === 1 ? "" : "es"} and stay at or above ${targetPercentage}%.</p>
                    ${futureMissMarkup}
                    ${skippedNote}
                `,
                "success"
            ));
            return;
        }

        renderPanel(attendanceResult, getPanel(
            "Attendance summary",
            `
                <p><strong>${totals.attended}</strong> attended out of <strong>${totals.total}</strong> lectures.</p>
                <p>Current attendance: <strong>${currentSummary.percentage.toFixed(2)}%</strong>.</p>
                <p>Do not bunk. Attend <strong>${currentSummary.recoveryClasses}</strong> more consecutive lecture${currentSummary.recoveryClasses === 1 ? "" : "s"} to reach ${targetPercentage}%.</p>
                ${futureMissMarkup}
                ${formulaNote}
                ${skippedNote}
            `,
            "warning"
        ));
    });

    attendanceReset.addEventListener("click", () => {
        attendanceInput.value = "";
        attendanceFutureMiss.value = "";
        localStorage.removeItem(storageKeys.attendance);
        localStorage.removeItem(storageKeys.attendanceFutureMiss);
        clearPanel(attendanceResult);
    });
}

function initPyqTool() {
    const pyqInput = document.getElementById("pyqInput");
    const pyqFile = document.getElementById("pyqFile");
    const pyqAnalyze = document.getElementById("pyqAnalyze");
    const pyqReset = document.getElementById("pyqReset");
    const pyqResult = document.getElementById("pyqResult");

    function renderTopicMarkup(topics, emptyMessage, icon) {
        if (!topics.length) {
            return `<div class="topic-line">${emptyMessage}</div>`;
        }

        return topics.map((topic) => {
            const count = Math.max(1, Number(topic.count) || 1);
            const exampleMarkup = topic.example
                ? `<div class="topic-evidence">Example: ${escapeHtml(topic.example)}</div>`
                : "";

            return `
                <div class="topic-line">
                    <div>${icon} <strong>${escapeHtml(topic.name)}</strong> (${count} ${count === 1 ? "question" : "questions"})</div>
                    ${exampleMarkup}
                </div>
            `;
        }).join("");
    }

    function renderPriorityMarkup(questions) {
        if (!questions.length) {
            return `<div class="topic-line">No question-level priority could be inferred from this PYQ set.</div>`;
        }

        return questions.map((item) => `
            <div class="question-card">
                <div class="priority-head">
                    <strong>${escapeHtml(item.priority === "high" ? "High-weight question" : item.priority === "medium" ? "Important question" : "Worth revising")}</strong>
                    <span class="priority-score">Score ${escapeHtml(String(item.score || 0))}</span>
                </div>
                <p>${escapeHtml(item.question || "")}</p>
                ${item.topics && item.topics.length ? `<p class="topic-evidence">Topics: ${escapeHtml(item.topics.join(", "))}</p>` : ""}
                ${item.reason ? `<p class="topic-evidence">Why: ${escapeHtml(item.reason)}</p>` : ""}
            </div>
        `).join("");
    }

    function renderFocusMarkup(focusSummary) {
        const mustFocusTopics = Array.isArray(focusSummary?.mustFocusTopics) ? focusSummary.mustFocusTopics : [];
        const tips = Array.isArray(focusSummary?.tips) ? focusSummary.tips : [];

        if (!mustFocusTopics.length && !tips.length) {
            return `<div class="topic-line">No extra exam focus advice was generated for this run.</div>`;
        }

        return `
            ${mustFocusTopics.length ? `<div class="chip-row">${mustFocusTopics.map((topic) => `<span class="chip">${escapeHtml(topic)}</span>`).join("")}</div>` : ""}
            ${tips.map((tip) => `<div class="topic-line">${escapeHtml(tip)}</div>`).join("")}
        `;
    }

    function getAnalysisLabel(data) {
        const questionCount = Number(data.questionCount) || 0;
        const countLabel = questionCount
            ? `Analyzed <strong>${questionCount}</strong> question${questionCount === 1 ? "" : "s"}.`
            : "";

        const modeLabel = ({
            hybrid: "Hybrid summary: local cleanup + Groq topic clustering.",
            "local-cleanup": "Local cleanup provided the final topic summary.",
            "local-fallback": "Local cleanup was used because the model output was not reliable."
        }[data.analysisMode] || "Topic summary generated from your input.");

        const freshnessLabel = data.cached
            ? "Served from cache for the same input."
            : (data.fallback ? "Fresh fallback analysis from local cleanup." : "Fresh analysis from the AI backend.");

        return [countLabel, modeLabel, freshnessLabel].filter(Boolean).join(" ");
    }

    pyqInput.value = localStorage.getItem(storageKeys.pyq) || "";

    pyqInput.addEventListener("input", () => {
        localStorage.setItem(storageKeys.pyq, pyqInput.value);
    });

    pyqFile.addEventListener("change", async (event) => {
        const file = event.target.files && event.target.files[0];
        if (!file) {
            return;
        }

        if (!/\.txt$/i.test(file.name)) {
            renderPanel(pyqResult, getPanel(
                "Unsupported file type",
                "<p>Please upload a plain <strong>.txt</strong> file.</p>",
                "error"
            ));
            pyqFile.value = "";
            return;
        }

        try {
            const text = await file.text();
            pyqInput.value = text;
            localStorage.setItem(storageKeys.pyq, text);
            renderPanel(pyqResult, getPanel(
                "Text file loaded",
                `<p><strong>${escapeHtml(file.name)}</strong> is ready. Click <strong>Analyze with AI</strong> when you want the topic summary.</p>`
            ));
        } catch (error) {
            renderPanel(pyqResult, getPanel(
                "Could not read file",
                "<p>Something went wrong while reading the file. Try another `.txt` file or paste the content manually.</p>",
                "error"
            ));
        }
    });

    pyqAnalyze.addEventListener("click", async () => {
        const questions = pyqInput.value.trim();

        if (!questions) {
            renderPanel(pyqResult, getPanel(
                "Add PYQ text first",
                "<p>Paste previous year questions or load a `.txt` file before running the analyzer.</p>",
                "error"
            ));
            return;
        }

        renderLoading(pyqResult, "Contacting Groq AI API... (takes 3-5 sec)");

        try {
            const data = await postJson(`${API_BASE}/analyze-pyq`, { questions });
            const topics = Array.isArray(data.topics) ? data.topics : [];
            const priorityQuestions = Array.isArray(data.priorityQuestions) ? data.priorityQuestions : [];
            const likelySubjects = Array.isArray(data.likelySubjects) ? data.likelySubjects : [];
            const high = topics.filter((topic) => Number(topic.count) >= 2);
            const medium = topics.filter((topic) => Number(topic.count) === 1);
            const highMarkup = renderTopicMarkup(
                high,
                "No topic repeated across multiple questions in this run.",
                "&#128293;"
            );
            const mediumMarkup = renderTopicMarkup(
                medium,
                "No single-question topics were kept after cleanup.",
                "&#11088;"
            );
            const helperMarkup = data.message
                ? `<p class="result-meta">${escapeHtml(data.message)}</p>`
                : "";
            const subjectMatchMarkup = likelySubjects.length
                ? `<p class="result-meta">Closest syllabus match: <strong>${escapeHtml(likelySubjects.map((subject) => `${subject.title} (Sem ${subject.semester})`).join(", "))}</strong>.</p>`
                : "";

            renderPanel(pyqResult, getPanel(
                "PYQ topic summary",
                `
                    <div class="result-stack">
                        <div class="topic-group">
                            <strong>&#128293; Repeated topics</strong>
                            ${highMarkup}
                        </div>
                        <div class="topic-group">
                            <strong>&#11088; Other useful topics</strong>
                            ${mediumMarkup}
                        </div>
                        <div class="topic-group">
                            <strong>&#127919; Higher-weight questions</strong>
                            ${renderPriorityMarkup(priorityQuestions)}
                        </div>
                        <div class="topic-group">
                            <strong>&#128161; Exam focus</strong>
                            ${renderFocusMarkup(data.focusSummary)}
                        </div>
                    </div>
                    <p class="result-meta">${getAnalysisLabel(data)}</p>
                    ${subjectMatchMarkup}
                    ${helperMarkup}
                `,
                "success"
            ));
        } catch (error) {
            renderPanel(pyqResult, getPanel(
                "Could not analyze with AI",
                `<p>${escapeHtml(error.message)}</p><p class="result-meta">Check that the <strong>GROQ_API_KEY</strong> environment variable is configured on the backend.</p>`,
                "error"
            ));
        }
    });

    pyqReset.addEventListener("click", () => {
        pyqInput.value = "";
        pyqFile.value = "";
        localStorage.removeItem(storageKeys.pyq);
        clearPanel(pyqResult);
    });
}

function initVivaTool() {
    const subjectSelect = document.getElementById("vivaSubject");
    const topicSelect = document.getElementById("vivaTopic");
    const vivaGenerate = document.getElementById("vivaGenerate");
    const vivaReset = document.getElementById("vivaReset");
    const vivaResult = document.getElementById("vivaResult");

    function populateSubjects() {
        const savedSubject = localStorage.getItem(storageKeys.vivaSubject) || "";
        subjectSelect.innerHTML = '<option value="">Select a subject</option>';
        subjectSelect.disabled = !syllabusCatalog.length;

        const semesterBuckets = syllabusCatalog.reduce((map, subject) => {
            const key = String(subject.semester || 0);

            if (!map.has(key)) {
                map.set(key, []);
            }

            map.get(key).push(subject);
            return map;
        }, new Map());

        Array.from(semesterBuckets.keys())
            .sort((left, right) => Number(left) - Number(right))
            .forEach((semester) => {
                const group = document.createElement("optgroup");
                group.label = `Semester ${semester}`;

                semesterBuckets.get(semester)
                    .sort((left, right) => left.title.localeCompare(right.title))
                    .forEach((subject) => {
                        const option = document.createElement("option");
                        option.value = subject.title;
                        option.textContent = subject.kind === "theory"
                            ? subject.title
                            : `${subject.title} (${subject.kind})`;

                        if (subject.title === savedSubject) {
                            option.selected = true;
                        }

                        group.appendChild(option);
                    });

                subjectSelect.appendChild(group);
            });

        populateTopics(subjectSelect.value);
    }

    function populateTopics(subject) {
        const savedTopic = localStorage.getItem(storageKeys.vivaTopic) || "";
        const topics = getSyllabusSubjectEntry(subject)?.topics || [];

        topicSelect.innerHTML = '<option value="">Select a topic</option>';
        topicSelect.disabled = !topics.length;

        topics.forEach((topic) => {
            const option = document.createElement("option");
            option.value = topic;
            option.textContent = topic;
            if (topic === savedTopic) {
                option.selected = true;
            }
            topicSelect.appendChild(option);
        });
    }

    function saveVivaSelections() {
        if (subjectSelect.value) {
            localStorage.setItem(storageKeys.vivaSubject, subjectSelect.value);
        } else {
            localStorage.removeItem(storageKeys.vivaSubject);
        }

        if (topicSelect.value) {
            localStorage.setItem(storageKeys.vivaTopic, topicSelect.value);
        } else {
            localStorage.removeItem(storageKeys.vivaTopic);
        }
    }

    function renderVivaQuestions(questions) {
        currentVivaState.questions = questions.map((item) => ({
            question: item.question,
            answer: item.answer || ""
        }));

        const cards = currentVivaState.questions.map((question, index) => `
            <div class="question-card">
                <strong>Question ${index + 1}</strong>
                <p>${escapeHtml(question.question)}</p>
                <div class="answer-box" id="vivaAnswer${index}" hidden>
                    <strong>Answer cue</strong>
                    <p>${escapeHtml(question.answer)}</p>
                </div>
                <div class="button-row">
                    ${question.answer ? `<button class="btn btn-secondary toggle-answer" type="button" data-index="${index}"><i class="fa-solid fa-eye"></i> Show Answer</button>` : ""}
                    <button class="btn btn-secondary ask-tutor-viva" type="button" data-index="${index}"><i class="fa-solid fa-robot"></i> Ask AI Tutor</button>
                    <button class="btn btn-secondary next-viva-question" type="button" data-index="${index}"><i class="fa-solid fa-forward"></i> Next</button>
                </div>
            </div>
        `).join("");

        renderPanel(vivaResult, getPanel(
            "Viva Questions",
            `
                <div class="question-list">${cards}</div>
                <p class="result-meta">Subject: <strong>${escapeHtml(currentVivaState.subject)}</strong> | Topic: <strong>${escapeHtml(currentVivaState.topic)}</strong></p>
            `,
            "success"
        ));
    }

    async function requestVivaQuestions() {
        const subject = subjectSelect.value;
        const topic = topicSelect.value;

        if (!syllabusCatalog.length) {
            renderPanel(vivaResult, getPanel(
                "Syllabus is unavailable",
                "<p>The first-year syllabus catalog could not be loaded from the local server.</p>",
                "error"
            ));
            return;
        }

        if (!subject || !topic) {
            renderPanel(vivaResult, getPanel(
                "Choose a subject and topic",
                "<p>Select both fields before generating viva questions.</p>",
                "error"
            ));
            return;
        }

        currentVivaState.subject = subject;
        currentVivaState.topic = topic;
        saveVivaSelections();
        renderLoading(vivaResult, "Contacting Groq AI API... (takes 3-5 sec)");

        try {
            const data = await postJson(`${API_BASE}/generate-viva`, { subject, topic });
            const questions = Array.isArray(data.questions)
                ? data.questions.map((item) => {
                    if (typeof item === "string") {
                        return { question: item, answer: "" };
                    }
                    return item && item.question ? item : null;
                }).filter((item) => item && item.question)
                : [];

            if (!questions.length) {
                throw new Error("The Groq model did not return any viva questions.");
            }

            currentVivaState.subject = data.subject || subject;
            currentVivaState.topic = data.topic || topic;
            currentVivaState.code = data.code || getSyllabusSubjectEntry(subject)?.code || "";
            currentVivaState.semester = data.semester ? `Semester ${data.semester}` : "";
            renderVivaQuestions(questions);
        } catch (error) {
            renderPanel(vivaResult, getPanel(
                "Could not generate viva questions",
                `<p>${escapeHtml(error.message)}</p><p class="result-meta">Make sure your backend server has the <strong>GROQ_API_KEY</strong> environment variable configured properly.</p>`,
                "error"
            ));
        }
    }

    subjectSelect.addEventListener("change", () => {
        populateTopics(subjectSelect.value);
        saveVivaSelections();
        clearPanel(vivaResult);
    });

    topicSelect.addEventListener("change", () => {
        saveVivaSelections();
        clearPanel(vivaResult);
    });

    vivaGenerate.addEventListener("click", requestVivaQuestions);

    vivaReset.addEventListener("click", () => {
        subjectSelect.value = "";
        topicSelect.innerHTML = '<option value="">Select a topic</option>';
        topicSelect.disabled = true;
        localStorage.removeItem(storageKeys.vivaSubject);
        localStorage.removeItem(storageKeys.vivaTopic);
        currentVivaState.subject = "";
        currentVivaState.topic = "";
        currentVivaState.questions = [];
        currentVivaState.code = "";
        currentVivaState.semester = "";
        clearPanel(vivaResult);
    });

    vivaResult.addEventListener("click", async (event) => {
        // Handle "Show Answer" toggle
        const toggleBtn = event.target.closest(".toggle-answer");
        if (toggleBtn) {
            const index = Number(toggleBtn.dataset.index);
            const answerBox = document.getElementById(`vivaAnswer${index}`);
            if (answerBox) {
                const isHidden = answerBox.hidden;
                answerBox.hidden = !isHidden;
                toggleBtn.innerHTML = isHidden
                    ? '<i class="fa-solid fa-eye-slash"></i> Hide Answer'
                    : '<i class="fa-solid fa-eye"></i> Show Answer';
            }
            return;
        }

        // Handle "Ask AI Tutor" button
        const tutorBtn = event.target.closest(".ask-tutor-viva");
        if (tutorBtn) {
            const index = Number(tutorBtn.dataset.index);
            const question = currentVivaState.questions[index]?.question;
            if (question) {
                const tutorInput = document.getElementById("tutorQuestion");
                const tutorSection = document.getElementById("tools");
                if (tutorInput) {
                    const contextQuestion = `[${currentVivaState.subject} - ${currentVivaState.topic}] ${question}`;
                    tutorInput.value = contextQuestion;
                    // Scroll to tutor and auto-ask
                    if (tutorSection) {
                        tutorSection.scrollIntoView({ behavior: "smooth" });
                    }
                    // Trigger the tutor ask button after a short delay for scroll
                    setTimeout(() => {
                        const tutorAskBtn = document.getElementById("tutorAsk");
                        if (tutorAskBtn) tutorAskBtn.click();
                    }, 500);
                }
            }
            return;
        }

        // Handle "Next Question" button — use fast pooled endpoint
        const nextBtn = event.target.closest(".next-viva-question");
        if (!nextBtn) {
            return;
        }

        if (!currentVivaState.subject || !currentVivaState.topic) {
            return;
        }

        const index = Number(nextBtn.dataset.index);
        const originalLabel = nextBtn.innerHTML;
        nextBtn.disabled = true;
        nextBtn.innerHTML = '<span class="spinner" aria-hidden="true"></span> Loading';

        try {
            const data = await postJson(`${API_BASE}/viva-next`, {
                subject: currentVivaState.subject,
                topic: currentVivaState.topic,
                currentQuestion: currentVivaState.questions[index]?.question || ""
            });

            const replacement = data.question;

            if (!replacement) {
                throw new Error(data.message || "No replacement question available.");
            }

            currentVivaState.questions[index] = {
                question: replacement.question,
                answer: replacement.answer || ""
            };
            renderVivaQuestions(currentVivaState.questions);
        } catch (error) {
            nextBtn.disabled = false;
            nextBtn.innerHTML = originalLabel;
            renderPanel(vivaResult, getPanel(
                "Could not refresh that question",
                `<p>${escapeHtml(error.message)}</p><p class="result-meta">Please verify the backend AI configuration and try again.</p>`,
                "error"
            ));
        }
    });

    populateSubjects();
}

function initTutorTool() {
    const tutorQuestion = document.getElementById("tutorQuestion");
    const tutorAsk = document.getElementById("tutorAsk");
    const tutorReset = document.getElementById("tutorReset");
    const tutorResult = document.getElementById("tutorResult");

    tutorAsk.addEventListener("click", async () => {
        const question = tutorQuestion.value.trim();

        if (!question) {
            renderPanel(tutorResult, getPanel(
                "Enter a question first",
                "<p>Ask anything about programming, revision, or technical concepts.</p>",
                "error"
            ));
            return;
        }

        renderLoading(tutorResult, "Contacting Groq AI API... (takes 3-5 sec)");

        try {
            const answer = await postJson(`${API_BASE}/smart-ask`, { question }, true);
            renderPanel(tutorResult, getPanel(
                "AI tutor answer",
                `<p>${escapeHtml(answer).replace(/\n/g, "<br>")}</p>`,
                "success"
            ));
        } catch (error) {
            renderPanel(tutorResult, getPanel(
                "Could not reach the AI tutor",
                `<p>${escapeHtml(error.message)}</p><p class="result-meta">Check that the backend has a valid <strong>GROQ_API_KEY</strong> and try again.</p>`,
                "error"
            ));
        }
    });

    tutorReset.addEventListener("click", () => {
        tutorQuestion.value = "";
        clearPanel(tutorResult);
    });
}

function initTechEasterEggs() {
    const toast = document.createElement("div");
    toast.className = "matrix-toast";
    toast.setAttribute("role", "status");
    toast.setAttribute("aria-live", "polite");
    document.body.appendChild(toast);

    let buffer = "";
    let toastTimer = null;

    function showToast(message) {
        toast.textContent = message;
        toast.classList.add("show");
        window.clearTimeout(toastTimer);
        toastTimer = window.setTimeout(() => toast.classList.remove("show"), 2200);
    }

    document.addEventListener("keydown", (event) => {
        const target = event.target;
        const isTyping = target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);

        if (isTyping || event.ctrlKey || event.metaKey || event.altKey || event.key.length !== 1) {
            return;
        }

        buffer = (buffer + event.key.toLowerCase()).slice(-6);

        if (buffer.endsWith("it")) {
            document.body.classList.toggle("matrix-mode");
            showToast(document.body.classList.contains("matrix-mode") ? "IT mode online" : "IT mode standby");
        }

        if (buffer.endsWith("anish")) {
            showToast("commit: keep_building_every_day");
        }
    });
}

document.addEventListener("DOMContentLoaded", async () => {
    await loadSyllabusCatalog();
    initNavigation();
    initReveals();
    initAttendanceTool();
    initPyqTool();
    initVivaTool();
    initTutorTool();
    initTechEasterEggs();
});
