const currentPage = window.location.pathname.split("/").pop() || "index.html";
const currentType = new URLSearchParams(window.location.search).get("type");

const headerLinks = [
    { page: "index.html",      label: "Summary"    },
    { page: "timeline.html",   label: "Timeline"   },
    { page: "breakdown.html",  label: "Breakdown"  },
    { page: "csv.html",        label: "Statistics", type: "statistics" },
    { page: "csv.html",        label: "Analyze",    type: "analyze" },
    { page: "monitoring.html", label: "Monitoring" },
];

const header = document.getElementById("header");
const title = document.createElement("h1");
title.textContent = "RATELProf Visualization";

const navigation = document.createElement("div");
headerLinks.forEach(({ page, type, label }) => {
    const link = document.createElement("a");
    link.href = `${page}${type ? `?type=${type}` : ""}`;
    link.textContent = label;
    if (currentPage === page && (!type || type === currentType)) {
        link.classList.add("active");
    }
    navigation.appendChild(link);
});

header.replaceChildren(title, navigation);
