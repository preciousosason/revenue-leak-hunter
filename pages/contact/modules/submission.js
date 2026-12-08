export async function submitInvestigation(payload) {
    const response = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Accept": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(payload)
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.success) {
        const message = result.error || Object.values(result.errors || {})[0] || "We couldn't submit your investigation. Please try again.";
        throw new Error(message);
    }
    return result;
}
