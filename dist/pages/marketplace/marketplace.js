import { mountCartAccess } from './cart-access.js';

mountCartAccess();
import { addOffer } from './cart.js';

const $ = id => document.getElementById(id);

const el = (tag, text, cls) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (cls) node.className = cls;
    return node;
};

async function api(path, signal) {
    const response = await fetch('/api/marketplace/' + path, {
        signal,
        credentials: 'same-origin'
    });

    if (!response.ok) throw Error('Request failed');

    const json = await response.json();

    if (!json.success) throw Error('Request failed');

    return json.data;
}

const params = new URLSearchParams(location.search);

let category =
    params.get('category') ||
    (/^\/marketplace\/category\/([a-z0-9-]+)$/.exec(location.pathname)?.[1] || '');

let page = Math.max(1, parseInt(params.get('page'), 10) || 1);
let categories = [];
let controller;

$('search').value = params.get('search') || '';
$('sort').value = params.get('sort') || 'featured';

for (const key of ['min', 'max']) {
    if (params.has(key)) {
        $(key).value = Number(params.get(key)) / 100;
    }
}

if (params.has('days')) {
    $('days').value = params.get('days');
}

function drawCategories() {
    const nav = $('categories');
    nav.replaceChildren();

    function createButton(name, slug, count) {
        const button = el('button', undefined, 'mp-category-button');

        const label = el('span', name);
        button.append(label);

        if (count !== undefined) {
            button.append(el('span', String(count), 'mp-category-count'));
        }

        button.type = 'button';
        button.setAttribute('aria-current', String(category === slug));

        button.onclick = () => {
            category = slug;
            page = 1;
            drawCategories();
            load();
        };

        return button;
    }

    nav.append(createButton('All services', '', categories.reduce(
        (total, item) => total + Number(item.service_count || 0), 0
    )));

    function branch(parent, target, seen) {
        for (const item of categories.filter(x => x.parent_id === parent)) {
            if (seen.has(item.id)) continue;

            const children = categories.some(x => x.parent_id === item.id);

            if (children) {
                const details = el('details', undefined, 'mp-category-branch');
                const summary = el('summary', item.name);

                details.open = true;
                details.append(summary);

                const button = createButton(
                    item.name,
                    item.slug,
                    item.service_count
                );

                details.append(button);

                branch(item.id, details, new Set([...seen, item.id]));

                target.append(details);
            } else {
                target.append(createButton(
                    item.name,
                    item.slug,
                    item.service_count
                ));
            }
        }
    }

    branch(null, nav, new Set());
}

function formatPrice(amount) {
    if (amount == null) return 'Request pricing';

    return new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: 'USD'
    }).format(amount / 100);
}

function createCard(service) {
    const card = el('article', undefined, 'mp-card');

    const cover = el('div', undefined, 'mp-cover');

    const imageWrap = el('div', undefined, 'mp-card-image');

    if (service.thumbnail_id) {
        const image = el('img');

        image.src = '/api/marketplace/media/' +
            encodeURIComponent(service.thumbnail_id);

        image.alt = '';
        image.loading = 'lazy';
        image.decoding = 'async';

        image.onerror = () => {
            image.remove();
            imageWrap.classList.add('mp-image-fallback');
        };

        imageWrap.append(image);
    } else {
        imageWrap.classList.add('mp-image-fallback');
    }

    const visualMark = el('span', 'L.', 'mp-image-mark');
    imageWrap.append(visualMark);

    if (service.featured) {
        const featured = el('span', 'FEATURED', 'mp-featured-label');
        imageWrap.append(featured);
    }

    cover.append(imageWrap);

    const body = el('div', undefined, 'mp-card-body');

    const categoryLabel = el(
        'span',
        service.featured ? 'LEAKENDIA SELECT' : 'DIGITAL SERVICE',
        'mp-card-kicker'
    );

    const title = el('h3', service.title);

    const summary = el(
        'p',
        service.summary || 'Explore this service to learn more about the scope and available options.',
        'mp-card-description'
    );

    const meta = el('div', undefined, 'mp-card-meta');

    if (service.featured_offer_delivery) {
        meta.append(el(
            'span',
            service.featured_offer_delivery + ' day delivery',
            'mp-card-delivery'
        ));
    }

    const pricing = el('div', undefined, 'mp-card-pricing');

    const priceLabel = el('span', 'STARTING FROM', 'mp-price-caption');

    const price = el(
        'strong',
        service.price_minor == null
            ? 'Custom quote'
            : formatPrice(service.price_minor),
        'mp-price'
    );

    const offerName = service.featured_offer_name
        ? el('span', service.featured_offer_name, 'mp-offer-name')
        : null;

    pricing.append(priceLabel, price);

    if (offerName) pricing.append(offerName);

    const actions = el('div', undefined, 'mp-card-actions');

    const details = el('a', 'View details', 'mp-card-details');

    details.href = '/marketplace/service/' +
        encodeURIComponent(service.slug);

    const add = el('button', undefined, 'mp-card-add');

    add.type = 'button';

    if (!service.featured_offer_id) {
        add.textContent = 'View options';
        add.disabled = true;
        add.title = 'No active service offer is available.';
    } else {
        add.textContent = 'Add to cart';

        add.onclick = async () => {
            if (add.disabled) return;

            add.disabled = true;
            add.textContent = 'Adding…';

            try {
                await addOffer(
                    service,
                    {
                        id: service.featured_offer_id,
                        name: service.featured_offer_name,
                        model: service.featured_offer_model,
                        price_minor: service.price_minor,
                        delivery_days: service.featured_offer_delivery,
                        currency: 'USD'
                    }
                );

                add.textContent = 'Added ✓';
                add.classList.add('is-added');

                window.dispatchEvent(new CustomEvent('leakendia:cart-updated'));

                setTimeout(() => {
                    add.textContent = 'Add to cart';
                    add.classList.remove('is-added');
                    add.disabled = false;
                }, 1600);

            } catch (error) {
                add.textContent = 'Try again';
                add.title = error.message || 'Unable to add this service.';
                add.disabled = false;
            }
        };
    }

    actions.append(details, add);

    body.append(
        categoryLabel,
        title,
        summary,
        meta,
        pricing,
        actions
    );

    card.append(cover, body);

    return card;
}

async function load() {
    if (!$('filters').reportValidity()) return;

    if (
        $('min').value !== '' &&
        $('max').value !== '' &&
        Number($('min').value) > Number($('max').value)
    ) {
        $('status').textContent =
            'Minimum price must not exceed maximum price.';
        return;
    }

    controller?.abort();

    controller = new AbortController();

    const signal = controller.signal;

    const query = new URLSearchParams({
        page: String(page),
        sort: $('sort').value || 'featured'
    });

    if (category) query.set('category', category);

    if ($('search').value.trim()) {
        query.set('search', $('search').value.trim());
    }

    for (const key of ['min', 'max', 'days']) {
        if ($(key).value !== '') {
            query.set(
                key,
                String(
                    key === 'days'
                        ? Number($(key).value)
                        : Math.round(Number($(key).value) * 100)
                )
            );
        }
    }

    history.replaceState(null, '', '/marketplace?' + query);

    $('results-title').textContent =
        categories.find(item => item.slug === category)?.name ||
        'All services';

    $('status').textContent = 'Finding the right services…';
    $('cards').replaceChildren();
    $('pagination').hidden = true;

    try {
        const data = await api('services?' + query, signal);

        if (signal.aborted) return;

        if (data.items.length) {
            $('cards').append(...data.items.map(createCard));
        } else {
            const empty = el('div', undefined, 'mp-empty-state');

            empty.append(
                el('span', 'L.', 'mp-empty-mark'),
                el('h3', 'No matching services'),
                el(
                    'p',
                    'Try another search or clear some filters to see more services.'
                )
            );

            const reset = el('button', 'Clear filters', 'mp-empty-reset');

            reset.type = 'button';

            reset.onclick = () => $('reset').click();

            empty.append(reset);
            $('cards').append(empty);
        }

        $('status').textContent = data.items.length
            ? `${data.items.length} services on this page`
            : 'No published services match your selection.';

        $('pagination').hidden = page === 1 && !data.hasMore;

        $('prev').disabled = page === 1;
        $('next').disabled = !data.hasMore;

        $('page-number').textContent = 'Page ' + page;

    } catch (error) {
        if (!signal.aborted) {
            $('status').textContent =
                'Unable to load services. Please try again.';
        }
    }
}

for (const id of ['mp-search', 'filters']) {
    $(id).addEventListener('submit', event => {
        event.preventDefault();
        page = 1;
        load();
    });
}

$('sort').onchange = () => {
    page = 1;
    load();
};

$('reset').onclick = () => {
    category = '';
    page = 1;

    $('filters').reset();
    $('search').value = '';
    $('sort').value = 'featured';

    drawCategories();
    load();
};

$('prev').onclick = () => {
    if (page <= 1) return;
    page--;
    load();
};

$('next').onclick = () => {
    page++;
    load();
};

api('categories')
    .then(data => {
        categories = data;
        drawCategories();

        $('results-title').textContent =
            categories.find(item => item.slug === category)?.name ||
            'All services';
    })
    .catch(() => {
        $('categories').textContent = 'Categories unavailable.';
    });

load();
