import { services as serviceRegistry } from "../../../data/services/services.js";

const escapeHTML = value => String(value ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");

export async function loadServiceOptions(container, onChange) {
    if (!container) return [];
    const modules = await Promise.all(serviceRegistry.map(async item => {
        const loaded = await import(`../../../data/services/${item.slug}/service.js`);
        return loaded.default;
    }));
    const services = modules.filter(item => item?.id && item?.slug && item?.title)
        .sort((a, b) => (Number.parseInt(a.number, 10) || 999999) - (Number.parseInt(b.number, 10) || 999999));

    container.innerHTML = services.map(service => `
        <label class="invest-service">
            <input type="checkbox" name="services" value="${escapeHTML(service.id)}" data-service-id="${escapeHTML(service.id)}">
            <span class="invest-service-number">${escapeHTML(service.number || "—")}</span>
            <span class="invest-service-copy"><strong>${escapeHTML(service.title)}</strong><small>${escapeHTML(service.category || service.type || "Leakendia service")}</small></span>
            <span class="invest-service-mark" aria-hidden="true">+</span>
        </label>`).join("");

    container.addEventListener("change", event => {
        if (!event.target.matches('input[name="services"]')) return;
        event.target.closest(".invest-service")?.classList.toggle("is-selected", event.target.checked);
        onChange?.();
    });
    return services;
}

export function getSelectedServices(container, services) {
    const selected = new Set([...container.querySelectorAll('input[name="services"]:checked')]
        .map(input => input.dataset.serviceId));
    return services.filter(service => selected.has(service.id)).map(service => ({
        id: service.id, slug: service.slug, title: service.title,
        number: String(service.number || ""), category: String(service.category || ""),
        type: String(service.type || "")
    }));
}
