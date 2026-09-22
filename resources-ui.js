(function () {
    const resourceCatalog = Array.isArray(window.STUDY_RESOURCES) ? window.STUDY_RESOURCES : [];
    const typeLabels = {
        notes: "Notes",
        qb: "Question Bank",
        pyq: "PYQ Paper",
        practical: "Practical",
        assignment: "Assignment"
    };
    const typeIcons = {
        notes: "fa-file-lines",
        qb: "fa-clipboard-list",
        pyq: "fa-scroll",
        practical: "fa-flask",
        assignment: "fa-pen-to-square"
    };

    const state = {
        semester: "1",
        subject: "",
        type: "",
        unit: "",
        search: ""
    };

    const notesContainer = document.getElementById("notesContainer");
    const summary = document.getElementById("resourceSummary");
    const searchInput = document.getElementById("resourceSearch");
    const subjectSelect = document.getElementById("resourceSubject");
    const typeSelect = document.getElementById("resourceType");
    const unitSelect = document.getElementById("resourceUnit");
    const semesterButtons = document.querySelectorAll(".notes-tab");

    if (!notesContainer || !summary || !subjectSelect || !typeSelect || !unitSelect) {
        return;
    }

    function option(value, label) {
        return `<option value="${value}">${label}</option>`;
    }

    function setOptions(select, values, emptyLabel, selectedValue) {
        select.innerHTML = option("", emptyLabel) + values
            .map((value) => option(value, value))
            .join("");
        select.value = values.includes(selectedValue) ? selectedValue : "";
    }

    function getSemesterItems() {
        return resourceCatalog.filter((item) => String(item.semester) === state.semester);
    }

    function syncFilters() {
        const semesterItems = getSemesterItems();
        const subjects = [...new Set(semesterItems.map((item) => item.subject))].sort();
        const units = [...new Set(semesterItems
            .filter((item) => !state.subject || item.subject === state.subject)
            .filter((item) => !state.type || item.type === state.type)
            .map((item) => item.unit))]
            .sort((left, right) => left.localeCompare(right, undefined, { numeric: true }));

        setOptions(subjectSelect, subjects, "All subjects", state.subject);
        setOptions(unitSelect, units, "All units / papers", state.unit);
        state.subject = subjectSelect.value;
        state.unit = unitSelect.value;
    }

    function matches(item) {
        const text = [
            item.title,
            item.subject,
            item.type,
            typeLabels[item.type],
            item.unit,
            item.division
        ].join(" ").toLowerCase();

        return String(item.semester) === state.semester
            && (!state.subject || item.subject === state.subject)
            && (!state.type || item.type === state.type)
            && (!state.unit || item.unit === state.unit)
            && (!state.search || text.includes(state.search.toLowerCase()));
    }

    function renderCard(item) {
        const isAvailable = item.status === "available" && item.file && item.file !== "#";
        const action = isAvailable
            ? `<a class="resource-link" href="${item.file}" download><i class="fa-solid fa-download"></i> Download</a>`
            : `<span class="resource-link disabled"><i class="fa-solid fa-clock"></i> Coming soon</span>`;
        const icon = typeIcons[item.type] || "fa-file";

        return `<article class="glass-card notes-card">
            <div class="notes-card-head">
                <div class="resource-type-icon"><i class="fa-solid ${icon}"></i></div>
                <div>
                    <strong>${item.title}</strong>
                    <p>${item.subject}</p>
                </div>
            </div>
            <div class="resource-meta">
                <span>${typeLabels[item.type] || item.type}</span>
                <span>${item.unit}</span>
                <span>${item.division || "All"}</span>
            </div>
            <div class="resource-links">${action}</div>
        </article>`;
    }

    function render() {
        syncFilters();
        const results = resourceCatalog.filter(matches);
        const available = results.filter((item) => item.status === "available").length;

        summary.textContent = `${results.length} resources found (${available} available now).`;
        notesContainer.innerHTML = results.length
            ? results.map(renderCard).join("")
            : '<div class="result-panel warning">No resources match these filters yet.</div>';
    }

    semesterButtons.forEach((button) => {
        button.addEventListener("click", () => {
            semesterButtons.forEach((item) => item.classList.remove("active"));
            button.classList.add("active");
            state.semester = button.dataset.sem || "1";
            state.subject = "";
            state.unit = "";
            render();
        });
    });

    searchInput?.addEventListener("input", () => {
        state.search = searchInput.value.trim();
        render();
    });

    subjectSelect.addEventListener("change", () => {
        state.subject = subjectSelect.value;
        state.unit = "";
        render();
    });

    typeSelect.addEventListener("change", () => {
        state.type = typeSelect.value;
        state.unit = "";
        render();
    });

    unitSelect.addEventListener("change", () => {
        state.unit = unitSelect.value;
        render();
    });

    render();
}());
