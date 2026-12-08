
import { mountQuotations } from "./quotations.js";
import { api } from "../core/api.js";

const styles = `
.crm-profile{color:#eee;font:13px/1.6 inherit}
.crm-profile h2{margin:0 0 14px;font-size:22px}
.crm-profile h3{margin:24px 0 10px;font-size:14px}
.crm-profile p{margin:5px 0;color:#aaa;overflow-wrap:anywhere}
.crm-profile label{display:grid;gap:6px;margin:10px 0;color:#aaa;font-size:11px}
.crm-profile input,.crm-profile select,.crm-profile textarea{width:100%;box-sizing:border-box;padding:10px;color:#eee;background:#1c1c1c;border:1px solid #444;border-radius:6px}
.crm-profile button{padding:9px 12px;margin:5px 5px 5px 0;color:#eee;background:#242424;border:1px solid #444;border-radius:6px;cursor:pointer}
.crm-profile button.primary{background:#ff3b30;border-color:#ff3b30}
.crm-profile button:disabled{opacity:.5;cursor:wait}
.crm-profile .crm-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.crm-profile .crm-tags{display:flex;flex-wrap:wrap;gap:6px;margin:10px 0}
.crm-profile .crm-tag{padding:5px 9px;border:1px solid #55413f;border-radius:20px;color:#ff9a93;font-size:10px}
.crm-profile .crm-note{white-space:pre-wrap;padding:9px;background:#1b1b1b;border-radius:6px}
.crm-profile .crm-divider{margin:18px 0;border:0;border-top:1px solid #333}
@media(max-width:520px){.crm-profile .crm-grid{grid-template-columns:1fr}}
`;

function localDateTimeValue(value) {
    if (!value) return "";

    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";

    const local = new Date(
        date.getTime() - date.getTimezoneOffset() * 60000
    );

    return local.toISOString().slice(0, 16);
}

export async function openCustomerProfile(id, openConversation, refresh) {
    const dialog = document.createElement("dialog");

    Object.assign(dialog.style, {
        background: "#141414",
        color: "#eee",
        border: "1px solid #555",
        borderRadius: "12px",
        padding: "24px",
        width: "min(720px,94vw)",
        maxHeight: "88vh",
        overflow: "auto"
    });

    const endpoint =
        "/api/admin/customer-profile/" + encodeURIComponent(id);

    const style = document.createElement("style");
    style.textContent = styles;
    dialog.append(style);

    const root = document.createElement("div");
    root.className = "crm-profile";
    dialog.append(root);

    const node = (tag, text, parent = root) => {
        const el = document.createElement(tag);

        if (text !== undefined && text !== null) {
            el.textContent = text;
        }

        parent.append(el);
        return el;
    };

    const actionButton = (text, fn, parent = root, primary = false) => {
        const button = node("button", text, parent);

        button.type = "button";

        if (primary) button.className = "primary";

        button.onclick = async () => {
            button.disabled = true;

            try {
                await fn();
            } catch (error) {
                alert(error.message);
            } finally {
                button.disabled = false;
            }
        };

        return button;
    };

    const field = (labelText, control, parent = root) => {
        const label = node("label", labelText, parent);
        label.append(control);
        return control;
    };

    const input = (type, value = "") => {
        const el = document.createElement("input");
        el.type = type;
        el.value = value || "";
        return el;
    };

    const select = (options, value) => {
        const el = document.createElement("select");

        for (const [v, label] of options) {
            const option = document.createElement("option");
            option.value = v;
            option.textContent = label;
            el.append(option);
        }

        el.value = value;
        return el;
    };

    const line = () => {
        node("hr").className = "crm-divider";
    };

    const load = async () => {
        const [profile, crm, requests, notes, activity] =
            await Promise.all([
                api(endpoint),
                api(endpoint + "/crm"),
                api(endpoint + "/requests"),
                api(endpoint + "/notes"),
                api(endpoint + "/activity")
            ]);

        if (!dialog.open) return;

        root.replaceChildren(style);

        const customer = profile.customer;

        node("h2", customer.name || "Customer profile");
        node("p", customer.email || "No email");

        node(
            "p",
            `Business: ${customer.business || "Not provided"} · Website: ${customer.website || "Not provided"}`
        );

        node(
            "p",
            `Account: ${customer.status || "Legacy contact"} · Registered: ${customer.registered_at || "Not registered"}`
        );

        node(
            "p",
            `Email verified: ${customer.email_verified_at || "Not available"} · Last sign-in: ${customer.last_login_at || "Not available"}`
        );

        node("p", `Active sessions: ${profile.activeSessions ?? 0}`);

        if (customer.status) {
            for (const status of ["active", "suspended", "disabled"]) {
                if (status === customer.status) continue;

                actionButton("Set account " + status, async () => {
                    if (!confirm("Change account status to " + status + "?")) return;

                    await api(endpoint + "/status", {
                        method: "POST",
                        body: JSON.stringify({ status })
                    });

                    await load();
                    await refresh?.();
                });
            }

            actionButton("Revoke all sessions", async () => {
                if (!confirm("Sign this customer out everywhere?")) return;

                await api(endpoint + "/revoke", {
                    method: "POST",
                    body: "{}"
                });

                await load();
            });
        }

        line();

        node("h3", "Relationship management");

        const grid = node("div");
        grid.className = "crm-grid";

        const stage = field(
            "Lifecycle stage",
            select([
                ["prospect", "Prospect"],
                ["registered", "Registered customer"],
                ["client", "Client"]
            ], crm.crm.lifecycle_stage),
            grid
        );

        const owner = field(
            "Relationship owner",
            input("text", crm.crm.owner),
            grid
        );

        owner.maxLength = 120;
        owner.placeholder = "Team member / account owner";

        const followDate = field(
            "Next follow-up",
            input("datetime-local", localDateTimeValue(crm.crm.follow_up_at)),
            grid
        );

        const followStatus = field(
            "Follow-up status",
            select([
                ["not_scheduled", "Not scheduled"],
                ["scheduled", "Scheduled"],
                ["completed", "Completed"],
                ["no_follow_up", "No follow-up required"]
            ], crm.crm.follow_up_status),
            grid
        );

        actionButton("Save relationship details", async () => {
            const date = followDate.value
                ? new Date(followDate.value).toISOString()
                : null;

            await api(endpoint + "/crm", {
                method: "POST",
                body: JSON.stringify({
                    lifecycle_stage: stage.value,
                    owner: owner.value,
                    follow_up_at: date,
                    follow_up_status: followStatus.value
                })
            });

            await refresh?.();
            await load();
        }, root, true);

        node("h3", "Customer tags");

        const tags = node("div");
        tags.className = "crm-tags";

        for (const tag of crm.tags || []) {
            const chip = node("button", tag.name + " ×", tags);
            chip.className = "crm-tag";
            chip.title = "Remove tag";

            chip.onclick = async () => {
                await api(endpoint + "/tags", {
                    method: "DELETE",
                    body: JSON.stringify({ tag_id: tag.id })
                });

                await load();
                await refresh?.();
            };
        }

        const tagInput = input("text");
        tagInput.maxLength = 40;
        tagInput.placeholder = "Add or create a tag";

        field("Add tag", tagInput);

        actionButton("Add tag", async () => {
            if (!tagInput.value.trim()) {
                throw new Error("Enter a tag name.");
            }

            await api(endpoint + "/tags", {
                method: "POST",
                body: JSON.stringify({ name: tagInput.value })
            });

            await load();
            await refresh?.();
        });

        line();

        node("h3", "Conversations");

        for (const conversation of profile.conversations || []) {
            actionButton(
                `${conversation.subject || "Conversation"} · ${conversation.status}`,
                () => {
                    dialog.close();
                    openConversation?.(conversation.id);
                }
            );
        }

        if (!(profile.conversations || []).length) {
            actionButton("Start conversation", async () => {
                const result = await api(endpoint + "/conversation", {
                    method: "POST",
                    body: "{}"
                });

                await refresh?.();
                dialog.close();
                openConversation?.(result.conversationId);
            });
        }

        node("h3", "Service requests");

        if (!requests.requests.length) {
            node("p", "No service requests yet.");
        }

        for (const request of requests.requests) {
            const panel = node("details");

            node(
                "summary",
                `${request.order_reference || request.id} · ${request.status}`,
                panel
            );

            node(
                "p",
                request.requirements || "No project requirements supplied.",
                panel
            );

            for (const item of request.items || []) {
                node(
                    "p",
                    `${item.service_title} / ${item.offer_name} × ${item.quantity}`,
                    panel
                );
            }

            const quotePanel = node("details", undefined, panel);
            node("summary", "Manage quotations", quotePanel);

            quotePanel.addEventListener("toggle", () => {
                if (quotePanel.open && !quotePanel.dataset.loaded) {
                    quotePanel.dataset.loaded = "1";
                    mountQuotations(quotePanel, request.id);
                }
            });

            actionButton(
                "Open request conversation",
                () => {
                    dialog.close();
                    openConversation?.(request.conversation_id);
                },
                panel
            );
        }

        node("h3", "Internal notes (admin only)");

        const noteInput = node("textarea");
        noteInput.maxLength = 4000;
        noteInput.placeholder = "Private customer note";

        noteInput.style.cssText =
            "width:100%;min-height:90px;box-sizing:border-box;padding:10px;background:#1c1c1c;color:#eee;border:1px solid #444;border-radius:6px";

        actionButton("Save internal note", async () => {
            if (!noteInput.value.trim()) {
                throw new Error("Enter a note first.");
            }

            await api(endpoint + "/notes", {
                method: "POST",
                body: JSON.stringify({ note: noteInput.value })
            });

            await load();
        }, root, true);

        for (const note of notes.notes || []) {
            const paragraph = node("p", note.note);
            paragraph.className = "crm-note";
            node("small", note.created_at);
        }

        node("h3", "Customer activity");

        for (const event of activity.activity || []) {
            node(
                "p",
                `${event.created_at} · ${event.kind} · ${event.detail}`
            );
        }

        actionButton("Close profile", () => dialog.close());
    };

    document.body.append(dialog);

    dialog.addEventListener(
        "close",
        () => dialog.remove(),
        { once: true }
    );

    dialog.showModal();
    node("p", "Loading customer profile…");

    try {
        await load();
    } catch (error) {
        if (dialog.open) node("p", error.message);
    }
}
