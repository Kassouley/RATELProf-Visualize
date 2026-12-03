const monitoringRecords = [];
const monitoringHosts = [];
let monitoringMetrics = [];
let charts = [];

const chartColors = [
    "#3985e8", "#20a47b", "#e5a33c", "#a477d4",
    "#df6b72", "#40b5c9", "#8b9baa", "#d17b42"
];

document.addEventListener("DOMContentLoaded", () => {
    loadMonitoringData().catch(error => {
        console.error("Unable to load monitoring data:", error);
        alert('Monitoring data are not available. You need to profile your application using "ratelprof profile --monitoring".');
    });
});

async function loadMonitoringData() {
    if (!Array.isArray(__MONITORING_DATA__)) {
        throw new Error("Monitoring data manifest is missing or invalid");
    }

    for (const path of __MONITORING_DATA__) {
        const filename = String(path).split(/[\\/]/).pop();
        if (!filename) {
            throw new Error(`Invalid monitoring data file path: ${path}`);
        }

        const script = document.createElement("script");
        script.src = path;
        window.currentMonitoring = undefined;

        await new Promise((resolve, reject) => {
            script.onload = resolve;
            script.onerror = () => reject(
                new Error(`Unable to load monitoring data file: ${path}`)
            );
            document.head.appendChild(script);
        });
        script.remove();

        const data = window.currentMonitoring;
        if (!data || !Array.isArray(data.labels) || !data.samples) {
            throw new Error(`Invalid monitoring data file: ${path}`);
        }

        if (!monitoringMetrics.length) {
            monitoringMetrics = data.labels.map(([name, unit], index) => ({
                name,
                unit: unit.toLowerCase() === "bytes" ? "GB" : unit,
                scale: unit.toLowerCase() === "bytes" ? 1e9 : 1,
                index
            }));
        }

        const host = filename.replace(/\.js$/i, "");
        const gpus = data.gpus || {};
        monitoringHosts.push({ host, gpus });

        for (const [timestamp, gpuSamples] of Object.entries(data.samples)) {
            const timestampNs = Number(timestamp);
            if (!Number.isFinite(timestampNs) || !gpuSamples || typeof gpuSamples !== "object") {
                throw new Error(`Invalid monitoring sample in ${path}`);
            }

            for (const [gpu, values] of Object.entries(gpuSamples)) {
                if (!Array.isArray(values)) {
                    throw new Error(`Invalid GPU sample in ${path}`);
                }

                monitoringRecords.push({
                    host,
                    gpu,
                    timestamp: timestampNs,
                    values
                });
            }
        }
    }

    const firstTimestamp = monitoringRecords.reduce(
        (first, record) => Math.min(first, record.timestamp),
        Infinity
    );
    monitoringRecords.forEach(record => {
        record.seconds = (record.timestamp - firstTimestamp) / 1e9;
    });

    buildMetricUI();
    populateHostSelector();
    populateGpuSelector();

    document.getElementById("hostSelect").addEventListener("change", () => {
        populateGpuSelector();
        updateDashboard();
    });
    document.getElementById("gpuSelect").addEventListener("change", updateDashboard);

    updateDashboard();
}

function buildMetricUI() {
    const cards = document.getElementById("statisticsCards");
    const plots = document.getElementById("monitoringPlots");

    monitoringMetrics.forEach((metric, index) => {
        const card = document.createElement("div");
        card.className = "statistics-card";
        card.id = `metric${index}Card`;
        card.innerHTML = `
            <div class="statistics-title">
                <span>${escapeHtml(metric.name)}</span>
                <span class="statistics-unit">${escapeHtml(metric.unit)}</span>
            </div>
            <div class="statistics-main">
                <div class="statistics-main-value">
                    <span id="metric${index}Avg">--</span>
                    <small class="statistics-cap-inline" id="metric${index}CapInline" hidden></small>
                </div>
                <small>Average</small>
            </div>
            <div class="statistics-details">
                <div><span>Minimum</span><strong id="metric${index}Min">--</strong></div>
                <div><span>Maximum</span><strong id="metric${index}Max">--</strong></div>
                <div><span>Std. Dev.</span><strong id="metric${index}Std">--</strong></div>
            </div>
        `;
        cards.appendChild(card);

        const plot = document.createElement("div");
        plot.className = "plot-card";
        plot.id = `metric${index}Plot`;
        plot.innerHTML = `
            <div class="plot-header">
                <h4>${escapeHtml(metric.name)}</h4>
                <span>${escapeHtml(metric.unit)}</span>
            </div>
            <div class="plot-container"><canvas id="metric${index}Chart"></canvas></div>
        `;
        plots.appendChild(plot);
    });
}

function populateHostSelector() {
    const selector = document.getElementById("hostSelect");
    selector.replaceChildren(new Option("All Hosts", "all"));

    monitoringHosts.forEach(({ host }) => {
        selector.add(new Option(host, host));
    });
}

function populateGpuSelector() {
    const host = document.getElementById("hostSelect").value;
    const selector = document.getElementById("gpuSelect");
    selector.replaceChildren(new Option("All GPUs", "all"));

    const gpus = monitoringHosts
        .filter(item => host === "all" || item.host === host)
        .flatMap(item => Object.keys(item.gpus))
        .filter((gpu, index, all) => all.indexOf(gpu) === index)
        .sort((a, b) => Number(a) - Number(b));

    gpus.forEach(gpu => selector.add(new Option(`GPU ${gpu}`, gpu)));
}

function getFilteredRecords() {
    const host = document.getElementById("hostSelect").value;
    const gpu = document.getElementById("gpuSelect").value;

    return monitoringRecords
        .filter(record =>
            (host === "all" || record.host === host) &&
            (gpu === "all" || record.gpu === gpu)
        )
        .sort((a, b) => a.timestamp - b.timestamp);
}

function getStatistics(values) {
    const valid = values.filter(value => Number.isFinite(value) && value >= 0);
    if (!valid.length) return null;

    const average = valid.reduce((sum, value) => sum + value, 0) / valid.length;
    const variance = valid.reduce(
        (sum, value) => sum + (value - average) ** 2,
        0
    ) / valid.length;

    return {
        average,
        minimum: valid.reduce((min, value) => Math.min(min, value), Infinity),
        maximum: valid.reduce((max, value) => Math.max(max, value), -Infinity),
        deviation: Math.sqrt(variance)
    };
}

function updateDashboard() {
    const records = getFilteredRecords();
    document.getElementById("sampleCount").textContent = records.length;

    monitoringMetrics.forEach((metric, index) => {
        const values = records.map(record => getMetricValue(record, metric));
        const stats = getStatistics(values);
        const hasData = stats !== null;
        document.getElementById(`metric${index}Card`).hidden = !hasData;
        document.getElementById(`metric${index}Plot`).hidden = !hasData;
        if (!hasData) {
            charts[index]?.destroy();
            delete charts[index];
            return;
        }

        const fields = ["Avg", "Min", "Max", "Std"];
        const numbers = stats
            ? [stats.average, stats.minimum, stats.maximum, stats.deviation]
            : [];

        fields.forEach((field, fieldIndex) => {
            document.getElementById(`metric${index}${field}`).textContent =
                stats ? numbers[fieldIndex].toFixed(2) : "--";
        });

        updateMetricCap(metric, index, stats !== null);
        updateChart(index, metric, records);
    });
}

function getMetricValue(record, metric) {
    const value = Number(record.values[metric.index]);
    return Number.isFinite(value) ? value / metric.scale : NaN;
}

function updateMetricCap(metric, index, hasAverage) {
    const name = metric.name.toLowerCase();
    const field = name.includes("vram") || name.includes("memory")
        ? "vram_total"
        : name.includes("power")
            ? "power_cap"
            : null;
    const label = field === "vram_total"
        ? "VRAM capacity"
        : field === "power_cap"
            ? "Power cap"
            : "";
    const selectedHost = document.getElementById("hostSelect").value;
    const selectedGpu = document.getElementById("gpuSelect").value;
    const limits = field
        ? monitoringHosts
            .filter(item => selectedHost === "all" || item.host === selectedHost)
            .flatMap(item => Object.entries(item.gpus)
                .filter(([gpu]) => selectedGpu === "all" || gpu === selectedGpu)
                .map(([gpu, metadata]) => ({
                    host: item.host,
                    gpu,
                    value: Number(metadata?.[field])
                }))
            )
            .filter(limit => Number.isFinite(limit.value) && limit.value >= 0)
        : [];
    const inlineCap = document.getElementById(`metric${index}CapInline`);
    const showInline = selectedHost !== "all" &&
        selectedGpu !== "all" &&
        limits.length === 1 &&
        hasAverage;

    inlineCap.hidden = !showInline;
    
    if (showInline) {
        inlineCap.textContent = `/${(limits[0].value / metric.scale).toFixed(2)}`;
    }
}

function updateChart(index, metric, records) {
    const existing = charts[index];
    if (existing) existing.destroy();

    const selectedHost = document.getElementById("hostSelect").value;
    const timestamps = [...new Set(records.map(record => record.seconds))];
    const groups = new Map();

    records.forEach(record => {
        const label = selectedHost === "all"
            ? `${record.host} / GPU ${record.gpu}`
            : `GPU ${record.gpu}`;
        if (!groups.has(label)) groups.set(label, new Map());
        const value = getMetricValue(record, metric);
        groups.get(label).set(
            record.seconds,
            Number.isFinite(value) && value >= 0 ? value : null
        );
    });

    const datasets = [...groups]
        .filter(([, values]) =>
            [...values.values()].some(value => Number.isFinite(value) && value >= 0)
        )
        .map(([label, values], datasetIndex) => ({
        label,
        data: timestamps.map(timestamp => values.get(timestamp) ?? null),
        borderColor: chartColors[datasetIndex % chartColors.length],
        backgroundColor: chartColors[datasetIndex % chartColors.length],
        borderWidth: 2,
        pointRadius: 0,
        tension: 0.2,
        spanGaps: true
        }));
    const data = { labels: timestamps.map(seconds => `${seconds.toFixed(1)} s`), datasets };

    charts[index] = new Chart(document.getElementById(`metric${index}Chart`), {
        type: "line",
        data,
        options: {
            responsive: true,
            maintainAspectRatio: false,
            interaction: { intersect: false, mode: "nearest" },
            plugins: {
                legend: { display: true, position: "bottom" },
                tooltip: {
                    callbacks: {
                        label: context => context.parsed.y == null
                            ? context.dataset.label
                            : `${context.dataset.label}: ${context.parsed.y.toFixed(2)} ${metric.unit}`
                    }
                }
            },
            scales: {
                x: { title: { display: true, text: "Time" } },
                y: {
                    beginAtZero: true,
                    suggestedMax: metric.unit === "%" ? 100 : undefined,
                    title: {
                        display: true,
                        text: `${metric.name} (${metric.unit})`
                    }
                }
            }
        }
    });
}

function escapeHtml(value) {
    const element = document.createElement("span");
    element.textContent = value;
    return element.innerHTML;
}
