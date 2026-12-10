import { loadServiceOptions, getSelectedServices } from "./modules/discovery.js";
import { validateStep } from "./modules/validation.js";
import { submitInvestigation } from "./modules/submission.js";

const form = document.querySelector("#investigation-form");
if (form) {
    const steps = [...form.querySelectorAll("[data-invest-step]")];
    const progress = [...document.querySelectorAll("[data-progress-step]")];
    const serviceContainer = document.querySelector("#invest-service-options");
    const unknown = document.querySelector("#service-unknown");
    const errorBox = document.querySelector("#invest-error");
    const next = document.querySelector("#invest-next");
    const back = document.querySelector("#invest-back");
    const submit = document.querySelector("#invest-submit");
    const success = document.querySelector("#invest-success");
    const formShell = document.querySelector("#invest-form-shell");
    const stepTitle = document.querySelector("#invest-step-title");
    const stepHint = document.querySelector("#invest-step-hint");
    const titles = ["Where is the friction?", "Give us the business context.", "Where should we reach you?"];
    const hints = ["Choose the closest description. You don't need to diagnose the problem yourself.", "A little context helps us understand the business behind the numbers.", "Your details are used to follow up on this investigation."];
    let current = 1;
    let availableServices = [];

    const showError = message => { errorBox.textContent = message; errorBox.hidden = !message; };
    const selected = () => getSelectedServices(serviceContainer, availableServices);

    function render() {
        steps.forEach(el => { const active = Number(el.dataset.investStep) === current; el.hidden = !active; el.classList.toggle("is-active", active); });
        progress.forEach(el => { const n = Number(el.dataset.progressStep); el.classList.toggle("is-current", n === current); el.classList.toggle("is-complete", n < current); el.setAttribute("aria-current", n === current ? "step" : "false"); });
        stepTitle.textContent = titles[current - 1];
        stepHint.textContent = hints[current - 1];
        document.querySelector("#step-count").textContent = String(current).padStart(2, "0");
        back.hidden = current === 1;
        next.hidden = current === 3;
        submit.hidden = current !== 3;
        showError("");
    }

    function goTo(step) { current = Math.max(1, Math.min(3, step)); render(); form.scrollIntoView({ behavior: "smooth", block: "start" }); }

    document.querySelectorAll("[data-problem]").forEach(button => button.addEventListener("click", () => {
        document.querySelectorAll("[data-problem]").forEach(item => item.classList.toggle("is-selected", item === button));
        form.elements.problem.value = button.dataset.problem;
        showError("");
    }));

    unknown.addEventListener("change", () => {
        if (unknown.checked) serviceContainer.querySelectorAll('input[name="services"]').forEach(input => { input.checked = false; input.closest(".invest-service")?.classList.remove("is-selected"); });
    });

    next.addEventListener("click", () => {
        const errors = validateStep(current, form, selected(), unknown.checked);
        if (errors.length) return showError(errors[0]);
        goTo(current + 1);
    });
    back.addEventListener("click", () => goTo(current - 1));

form.addEventListener("submit", async event => {
    event.preventDefault();

    console.log("[Leakendia] Submit button clicked.");

        const errors = validateStep(3, form, selected(), unknown.checked);

            console.log("[Leakendia] Validation:", errors);

        if (errors.length) return showError(errors[0]);
     if (form.elements.extra_field_7f3a?.value?.trim()) {
    console.warn("[Leakendia] Honeypot triggered.");
    return;
}
        submit.disabled = true;
        submit.textContent = "Submitting investigation…";
        showError("");
        const payload = {
            name: form.elements.name.value.trim(),
            email: form.elements.email.value.trim(),
            business: form.elements.business.value.trim(),
            website: form.elements.website.value.trim(),
            offer: form.elements.offer.value.trim(),
            problem: form.elements.problem.value,
            message: form.elements.message.value.trim(),
            services: selected(),
            serviceUnknown: unknown.checked,
            companyWebsiteConfirm: "",
            analytics: window.LeakendiaAnalytics?.getContext?.() || null
        };
        try {
            const result = await submitInvestigation(payload);
            formShell.hidden = true;
            success.hidden = false;
            success.querySelector("[data-success-reference]").textContent = result.conversationId || "Received";
            success.scrollIntoView({ behavior: "smooth", block: "center" });
        } catch (error) {
            showError(error.message || "Submission failed. Please try again.");
            submit.disabled = false;
            submit.innerHTML = 'Submit investigation <span aria-hidden="true">↗</span>';
        }
    });

    render();
    loadServiceOptions(serviceContainer, () => { if (unknown.checked) unknown.checked = false; })
        .then(services => { availableServices = services; })
        .catch(error => { console.error("Contact service options failed to load", error); serviceContainer.innerHTML = '<p class="invest-service-error">Services could not be loaded. You can still request a diagnosis.</p>'; });
}
