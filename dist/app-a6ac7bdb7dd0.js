"use strict";
document.querySelectorAll('[data-year]').forEach(node => { node.textContent = String(new Date().getFullYear()); });
const select = (selector) => document.querySelector(selector);
const theme = select('#theme');
const systemTheme = matchMedia('(prefers-color-scheme: dark)');
const preferred = () => systemTheme.matches ? 'dark' : 'light';
let choice = null;
try {
    choice = localStorage.getItem('theme');
}
catch { }
function applyTheme() {
    const value = choice || preferred();
    document.documentElement.dataset.theme = value;
    theme.title = value === 'dark' ? 'Switch to Light mode' : 'Switch to Dark mode';
    theme.setAttribute('aria-label', theme.title);
    document.querySelectorAll('#cards canvas').forEach(canvas => draw(canvas));
}
theme.onclick = () => {
    choice = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    try {
        localStorage.setItem('theme', choice);
    }
    catch { }
    applyTheme();
};
systemTheme.addEventListener('change', applyTheme);
const homeLink = select('#nav .home-link');
const currentPage = location.pathname.split('/').pop() || 'index.html';
if (currentPage === new URL(homeLink.href).pathname.split('/').pop()) {
    homeLink.setAttribute('aria-current', 'page');
}
else {
    homeLink.removeAttribute('aria-current');
}
const menu = select('#menu');
function toggleMenu(open) {
    select('#nav').classList.toggle('open', open);
    menu.setAttribute('aria-expanded', String(open));
}
menu.onclick = () => toggleMenu(menu.getAttribute('aria-expanded') === 'false');
const categories = select('#categories');
function draw(canvas) {
    const context = canvas.getContext('2d');
    if (!context)
        return;
    const ctx = context;
    const dark = document.documentElement.dataset.theme === 'dark';
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.clearRect(0, 0, 360, 180);
    ctx.fillStyle = dark ? '#444' : '#d7d7d4';
    for (let x = 5; x < 360; x += 9)
        for (let y = 5; y < 180; y += 9)
            ctx.fillRect(x, y, 1, 1);
    const project = (x, y, z) => [180 + (x - y) * .88, 133 + (x + y) * .36 - z];
    function polygon(points, color) {
        ctx.beginPath();
        points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
        ctx.closePath();
        ctx.fillStyle = color;
        ctx.fill();
        ctx.strokeStyle = '#686867';
        ctx.lineWidth = .7;
        ctx.stroke();
    }
    function block(x, y, z, w, d, h, cap) {
        const a = project(x + w, y, z + h), b = project(x + w, y + d, z + h), c = project(x, y + d, z + h);
        polygon([c, b, project(x + w, y + d, z), project(x, y + d, z)], '#989896');
        polygon([a, b, project(x + w, y + d, z), project(x + w, y, z)], '#575756');
        polygon([project(x, y, z + h), a, b, c], cap);
    }
    switch (canvas.dataset.art) {
        case 'layers':
            for (let i = 0; i < 6; i++)
                block(-44, -44, i * 12, 88, 88, 5, '#e1e1df');
            break;
        case 'streams':
            for (let lane = 0; lane < 3; lane++) {
                const y = -48 + lane * 30;
                block(-62, y, 22, 124, 16, 4, '#aaaaa8');
                for (let i = 0; i < 4; i++)
                    block(-62 + i * 30 + lane * 3, y, 26, 18, 16, 17, '#dededc');
            }
            break;
        case 'routes':
            block(-65, -38, 20, 65, 10, 8, '#cacac8');
            block(-9, -38, 20, 10, 75, 8, '#cacac8');
            block(-9, 26, 20, 70, 11, 8, '#cacac8');
            for (const [x, y] of [[-65, -38], [-10, -38], [-10, 26], [55, 26]]) {
                block(x - 7, y - 7, 19, 24, 24, 25, '#e2e2e0');
            }
            break;
        case 'servers':
            for (let level = 0; level < 3; level++) {
                const base = level * 24;
                block(-45, -32, base, 90, 64, 18, '#d8d8d6');
                block(-35, 32, base + 6, 30, 1, 4, '#666664');
            }
            break;
        case 'processor':
            for (let pin = -30; pin <= 30; pin += 15) {
                block(pin, -54, 12, 7, 108, 5, '#bdbdbb');
                block(-54, pin, 12, 108, 7, 5, '#bdbdbb');
            }
            block(-40, -40, 16, 80, 80, 14, '#c4c4c2');
            block(-29, -29, 30, 58, 58, 13, '#dededc');
            for (const x of [-21, 2])
                for (const y of [-21, 2])
                    block(x, y, 43, 19, 19, 9, '#ededeb');
            break;
    }
}
const modules = [
    { id: 1, title: 'System Design', description: 'Low-Level Design (LLD), High-Level Design (HLD), and software architecture.', art: 'layers', href: 'system-design.html' },
    { id: 2, title: 'Apache Kafka', description: 'Event-driven architecture, producers, consumers, and stream processing.', art: 'streams' },
    { id: 3, title: 'Apache Camel', description: 'Enterprise integration patterns, message routing, and system integration.', art: 'routes' },
    { id: 4, title: 'Spring AI', description: 'AI-powered applications, LLM integration, embeddings, and RAG.', art: 'processor' },
    { id: 5, title: 'Backend Engineering', description: 'Java, Spring Boot, REST APIs, databases and backend development.', art: 'servers' }
];
const moduleOptions = select('#module-options');
for (const module of modules) {
    const row = document.createElement(module.href ? 'a' : 'div');
    row.className = 'module-option';
    row.textContent = module.title;
    if (module.href) {
        row.setAttribute('href', module.href);
        if (location.pathname.endsWith('/' + module.href))
            row.setAttribute('aria-current', 'page');
    }
    else {
        const status = document.createElement('small');
        status.textContent = 'Coming Soon';
        row.append(status);
    }
    moduleOptions.append(row);
}
function createModule(module) {
    const card = document.createElement(module.href ? 'a' : 'article');
    if (module.href)
        card.setAttribute('href', module.href);
    card.className = 'card';
    card.id = 'module-' + module.id;
    card.innerHTML = '<div class="art"><canvas width="720" height="360" aria-hidden="true"></canvas></div><div class="copy"><small></small><h3></h3><p></p></div>';
    card.querySelector('canvas').dataset.art = module.art;
    card.querySelector('small').textContent = 'Module ' + String(module.id).padStart(2, '0');
    card.querySelector('h3').textContent = module.title;
    card.querySelector('p').textContent = module.description;
    if (!module.href) {
        const badge = document.createElement('span');
        badge.className = 'badge';
        badge.textContent = 'Coming Soon';
        card.querySelector('.art').append(badge);
    }
    return card;
}
const library = document.querySelector('#cards');
if (library) {
    library.append(...modules.map(createModule));
    select('#count').textContent = modules.length + (modules.length === 1 ? ' module' : ' modules');
}
applyTheme();
const search = select('input[type=search]');
const results = select('#results');
const finder = select('.finder');
const designs = ['Low-Level Design (LLD)', 'High-Level Design (HLD)'];
const entries = [
    ...modules.map(module => ({
        title: module.title, description: module.description,
        path: module.href ? 'Learning Modules' : 'Learning Modules · Coming Soon',
        url: module.href || 'index.html#module-' + module.id,
        related: module.href ? designs : module.description.replace(/\.$/, '').split(/, (?:and )?/).slice(0, 3)
    })),
    { title: designs[0], description: 'Explore how objects and interfaces work together within a component.', path: 'Learning Modules / System Design', url: 'lld.html', related: ['System Design', designs[1]] },
    { title: designs[1], description: 'Explore how services connect and share data across a system.', path: 'Learning Modules / System Design', url: 'hld.html', related: ['System Design', designs[0]] },
    { title: 'Visualize Code', description: 'Step through Java code and inspect its execution state.', path: 'Abstrax', url: 'visualize-code.html', related: ['Low-Level Design (LLD)'] },
    { title: 'Home', description: 'Browse the developer learning library.', path: 'DevLearn', url: 'index.html', related: ['System Design', 'Apache Kafka'] }
];
const matches = select('#matches');
const preview = select('#preview');
let visible = [];
let active = 0;
select('#shortcut').textContent = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';
function highlight(index) {
    active = index;
    Array.from(matches.children).forEach((node, i) => node.setAttribute('aria-selected', String(i === active)));
    search.setAttribute('aria-activedescendant', 'match-' + active);
    const item = visible[active];
    preview.innerHTML = '<small></small><h3></h3><p></p><div class="related"></div><a></a>';
    preview.querySelector('small').textContent = item.path;
    preview.querySelector('h3').textContent = item.title;
    preview.querySelector('p').textContent = item.description;
    for (const concept of item.related) {
        const chip = document.createElement('button');
        chip.textContent = concept;
        chip.onclick = () => { search.value = concept; search.focus(); showResults(); };
        preview.querySelector('.related').append(chip);
    }
    const link = preview.querySelector('a');
    link.href = item.url;
    link.textContent = item.url.includes('#module') ? 'View module card' : 'Open page';
}
function showResults() {
    const query = search.value.trim().toLowerCase();
    visible = query ? entries.filter(item => [item.title, item.description, item.path, ...item.related].join(' ').toLowerCase().includes(query)) : entries.slice(0, 5);
    if (query)
        visible.sort((a, b) => Number(b.title.toLowerCase().includes(query)) - Number(a.title.toLowerCase().includes(query)));
    matches.replaceChildren();
    results.hidden = false;
    finder.classList.add('exploring');
    search.setAttribute('aria-expanded', 'true');
    select('#match-heading').textContent = query ? 'Search results' : 'Suggested modules';
    visible.forEach((item, index) => {
        const row = document.createElement('div');
        row.id = 'match-' + index;
        row.setAttribute('role', 'option');
        row.textContent = item.title;
        row.onpointerenter = event => { if (event.pointerType === 'mouse')
            highlight(index); };
        row.onmousedown = event => event.preventDefault();
        row.onclick = () => highlight(index);
        matches.append(row);
    });
    if (visible.length)
        highlight(0);
    else {
        search.removeAttribute('aria-activedescendant');
        matches.textContent = 'No matches.';
        preview.textContent = 'Try a module name or concept.';
    }
}
function closeSearch() {
    results.hidden = true;
    finder.classList.remove('exploring');
    search.setAttribute('aria-expanded', 'false');
    search.removeAttribute('aria-activedescendant');
}
search.oninput = showResults;
search.onfocus = showResults;
search.onclick = () => { if (results.hidden)
    showResults(); };
finder.addEventListener('focusout', event => {
    if (!finder.contains(event.relatedTarget))
        closeSearch();
});
document.addEventListener('click', event => {
    const target = event.target;
    if (!finder.contains(target))
        closeSearch();
    if (!categories.contains(target))
        categories.open = false;
    if (!select('#nav').contains(target) && !menu.contains(target))
        toggleMenu(false);
});
document.addEventListener('keydown', event => {
    if ((event.key === '/' && event.target !== search) || ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k')) {
        event.preventDefault();
        search.focus();
        showResults();
        return;
    }
    if (event.target === search && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
        event.preventDefault();
        if (results.hidden)
            showResults();
        else if (visible.length)
            highlight((active + (event.key === 'ArrowDown' ? 1 : -1) + visible.length) % visible.length);
        matches.children[active]?.scrollIntoView({ block: 'nearest' });
    }
    if (event.key === 'Enter' && event.target === search && !results.hidden && visible.length)
        location.assign(visible[active].url);
    if (event.key !== 'Escape')
        return;
    if (!results.hidden) {
        event.preventDefault();
        search.focus();
        closeSearch();
    }
    else if (categories.open) {
        categories.open = false;
        categories.querySelector('summary').focus();
    }
    else if (menu.getAttribute('aria-expanded') === 'true') {
        toggleMenu(false);
        menu.focus();
    }
});
document.querySelectorAll('.pattern-details').forEach(patternSection => {
    const tabs = Array.from(patternSection.querySelectorAll('[role=tab]'));
    function selectCategory(index) {
        tabs.forEach((tab, i) => {
            tab.setAttribute('aria-selected', String(i === index));
            tab.tabIndex = i === index ? 0 : -1;
            document.getElementById(tab.getAttribute('aria-controls')).hidden = i !== index;
        });
    }
    tabs.forEach((tab, index) => {
        tab.onclick = () => selectCategory(index);
        tab.onkeydown = event => {
            const positions = { ArrowLeft: (index + tabs.length - 1) % tabs.length, ArrowRight: (index + 1) % tabs.length, Home: 0, End: tabs.length - 1 };
            if (!(event.key in positions))
                return;
            event.preventDefault();
            selectCategory(positions[event.key]);
            tabs[positions[event.key]].focus();
        };
    });
    const followPattern = () => {
        const row = document.getElementById(location.hash.slice(1));
        const panel = row?.closest('[role=tabpanel]');
        if (!panel || !patternSection.contains(panel))
            return;
        patternSection.open = true;
        selectCategory(tabs.findIndex(tab => tab.getAttribute('aria-controls') === panel.id));
        row?.scrollIntoView({ block: 'nearest' });
    };
    window.addEventListener('hashchange', followPattern);
    followPattern();
});
