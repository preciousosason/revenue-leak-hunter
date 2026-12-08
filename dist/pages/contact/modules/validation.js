export function validateStep(step, form, selectedServices, serviceUnknown) {
    const errors = [];
    const value = name => form.elements[name]?.value?.trim() || "";
    if (step === 1 && !value("problem")) errors.push("Choose the area you want investigated.");
    if (step === 2) {
        if (value("offer").length < 3) errors.push("Describe what your business offers.");
        if (!selectedServices.length && !serviceUnknown) errors.push("Choose a service or select ‘Help me diagnose it’.");
        const website = value("website");
        if (website) {
            try { const url = new URL(website); if (!["http:", "https:"].includes(url.protocol)) throw new Error(); }
            catch { errors.push("Enter a valid website URL, including https://."); }
        }
    }
    if (step === 3) {
        if (value("name").length < 2) errors.push("Enter your name.");
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value("email"))) errors.push("Enter a valid email address.");
        if (value("message").length > 5000) errors.push("Your message must be 5,000 characters or fewer.");
    }
    return errors;
}
