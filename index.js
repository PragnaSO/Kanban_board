const STORAGE_KEY = "kanban.board.tasks.v2";
const THEME_KEY = "kanban.board.theme";
const COLUMNS = ["todo", "inprogress", "done"];
const PRIORITIES = ["high", "medium", "low"];
const PRIORITY_TO_COLUMN = {
	high: "inprogress",
	medium: "todo",
	low: "done",
};
const WIP_LIMITS = {
	todo: 8,
	inprogress: 4,
	done: Number.POSITIVE_INFINITY,
};
const SLA_DAYS = {
	high: 2,
	medium: 5,
	low: 10,
};
const HISTORY_LIMIT = 60;

let tasks = loadTasks();
let draggedTaskId = null;
let undoStack = [];
let redoStack = [];
let activeFilters = {
	query: "",
	priority: "all",
	dueDate: "",
};

const board = document.getElementById("board");
const lists = Array.from(document.querySelectorAll(".task-list"));
const searchInput = document.getElementById("searchInput");
const priorityFilter = document.getElementById("priorityFilter");
const dueFilter = document.getElementById("dueFilter");
const addTrendingTasksBtn = document.getElementById("addTrendingTasks");
const undoActionBtn = document.getElementById("undoAction");
const redoActionBtn = document.getElementById("redoAction");
const clearFilters = document.getElementById("clearFilters");
const themeToggle = document.getElementById("themeToggle");
const wipNotice = document.getElementById("wipNotice");
const statTotal = document.getElementById("statTotal");
const statCompletion = document.getElementById("statCompletion");
const statOverdue = document.getElementById("statOverdue");
const statHigh = document.getElementById("statHigh");

const taskModal = document.getElementById("taskModal");
const modalTitle = document.getElementById("modalTitle");
const closeModalBtn = document.getElementById("closeModal");
const cancelModalBtn = document.getElementById("cancelModal");
const taskForm = document.getElementById("taskForm");
const taskIdInput = document.getElementById("taskId");
const taskTitleInput = document.getElementById("taskTitle");
const taskPriorityInput = document.getElementById("taskPriority");
const taskDueDateInput = document.getElementById("taskDueDate");
const taskAssigneeInput = document.getElementById("taskAssignee");
const taskColumnInput = document.getElementById("taskColumn");

const TRENDING_PROBLEM_TEMPLATES = [
	{
		title: "Design AI misuse reporting workflow",
		priority: "high",
		dueDate: isoDateFromToday(4),
		assignee: "Policy Team",
	},
	{
		title: "Patch critical dependency CVEs",
		priority: "high",
		dueDate: isoDateFromToday(2),
		assignee: "Security Ops",
	},
	{
		title: "Plan climate-risk business continuity drill",
		priority: "medium",
		dueDate: isoDateFromToday(8),
		assignee: "Operations",
	},
	{
		title: "Track misinformation spikes on launch topics",
		priority: "medium",
		dueDate: isoDateFromToday(6),
		assignee: "Comms",
	},
	{
		title: "Optimize cloud cost during demand volatility",
		priority: "medium",
		dueDate: isoDateFromToday(10),
		assignee: "Platform",
	},
	{
		title: "Complete supplier risk fallback checklist",
		priority: "low",
		dueDate: isoDateFromToday(14),
		assignee: "Procurement",
	},
	{
		title: "Audit accessibility gaps for public services",
		priority: "low",
		dueDate: isoDateFromToday(12),
		assignee: "UX",
	},
];

init();

function init() {
	applyTheme(loadTheme());

	board.addEventListener("click", handleBoardClick);
	taskForm.addEventListener("submit", handleTaskSubmit);

	closeModalBtn.addEventListener("click", closeModal);
	cancelModalBtn.addEventListener("click", closeModal);
	taskModal.addEventListener("click", handleModalBackdropClick);
	document.addEventListener("keydown", handleEscapeClose);

	searchInput.addEventListener("input", handleFilterChange);
	priorityFilter.addEventListener("change", handleFilterChange);
	dueFilter.addEventListener("change", handleFilterChange);
	addTrendingTasksBtn.addEventListener("click", addTrendingProblemTasks);
	undoActionBtn.addEventListener("click", undoLastChange);
	redoActionBtn.addEventListener("click", redoLastChange);
	clearFilters.addEventListener("click", resetFilters);
	themeToggle.addEventListener("click", toggleTheme);
	taskPriorityInput.addEventListener("change", syncColumnFromPriority);

	for (const list of lists) {
		list.addEventListener("dragover", handleDragOver);
		list.addEventListener("dragleave", handleDragLeave);
		list.addEventListener("drop", handleDrop);
	}

	renderBoard();
	updateHistoryButtons();
}

function handleBoardClick(event) {
	const addButton = event.target.closest("[data-open-modal]");
	if (addButton) {
		openCreateModal(addButton.dataset.openModal);
		return;
	}

	const editButton = event.target.closest(".edit-btn");
	if (editButton) {
		openEditModal(editButton.dataset.taskId);
		return;
	}

	const deleteButton = event.target.closest(".delete-btn");
	if (deleteButton) {
		deleteTask(deleteButton.dataset.taskId);
	}
}

function handleTaskSubmit(event) {
	event.preventDefault();
	if (!taskForm.reportValidity()) {
		return;
	}

	const payload = collectModalPayload();
	if (!payload) {
		return;
	}

	const existingId = taskIdInput.value.trim();
	let saved = false;
	mutateTasks(() => {
		if (existingId) {
			const task = tasks.find((item) => item.id === existingId);
			if (!task) {
				return false;
			}
			if (task.column !== payload.column && isWipLimitReached(payload.column)) {
				showWipNotice(payload.column);
				return false;
			}
			task.title = payload.title;
			task.priority = payload.priority;
			task.dueDate = payload.dueDate;
			task.assignee = payload.assignee;
			if (task.column !== payload.column) {
				const previousColumn = task.column;
				task.column = payload.column;
				task.order = nextOrderForColumn(payload.column);
				normalizeColumnOrder(previousColumn);
			}
		} else {
			if (isWipLimitReached(payload.column)) {
				showWipNotice(payload.column);
				return false;
			}
			tasks.push({
				id: createId(),
				title: payload.title,
				priority: payload.priority,
				dueDate: payload.dueDate,
				assignee: payload.assignee,
				column: payload.column,
				order: nextOrderForColumn(payload.column),
				createdAt: Date.now(),
			});
		}

		normalizeColumnOrder(payload.column);
		saved = true;
		return true;
	});

	if (saved) {
		closeModal();
	}
}

function collectModalPayload() {
	const title = taskTitleInput.value.trim();
	const priority = taskPriorityInput.value;
	const column = columnFromPriority(priority);
	const dueDate = taskDueDateInput.value;
	const assignee = taskAssigneeInput.value.trim();

	if (!title || !dueDate || !assignee || !PRIORITIES.includes(priority) || !COLUMNS.includes(column)) {
		return null;
	}

	return {
		title,
		priority,
		dueDate,
		assignee,
		column,
	};
}

function deleteTask(taskId) {
	if (!taskId) {
		return;
	}

	mutateTasks(() => {
		const removed = tasks.find((task) => task.id === taskId);
		if (!removed) {
			return false;
		}
		tasks = tasks.filter((task) => task.id !== taskId);
		normalizeColumnOrder(removed.column);
		return true;
	});
}

function openCreateModal(defaultColumn) {
	const priority = priorityFromColumn(defaultColumn);
	modalTitle.textContent = "Add Task";
	taskForm.reset();
	taskIdInput.value = "";
	taskPriorityInput.value = priority;
	syncColumnFromPriority();
	openModal();
}

function openEditModal(taskId) {
	const task = tasks.find((item) => item.id === taskId);
	if (!task) {
		return;
	}

	modalTitle.textContent = "Edit Task";
	taskIdInput.value = task.id;
	taskTitleInput.value = task.title;
	taskPriorityInput.value = task.priority;
	taskDueDateInput.value = task.dueDate || "";
	taskAssigneeInput.value = task.assignee || "";
	syncColumnFromPriority();
	openModal();
}

function syncColumnFromPriority() {
	taskColumnInput.value = columnFromPriority(taskPriorityInput.value);
}

function openModal() {
	taskModal.classList.add("open");
	taskModal.setAttribute("aria-hidden", "false");
	window.setTimeout(() => taskTitleInput.focus(), 0);
}

function closeModal() {
	taskModal.classList.remove("open");
	taskModal.setAttribute("aria-hidden", "true");
}

function handleModalBackdropClick(event) {
	if (event.target === taskModal) {
		closeModal();
	}
}

function handleEscapeClose(event) {
	if (event.key === "Escape" && taskModal.classList.contains("open")) {
		closeModal();
	}
}

function handleFilterChange() {
	activeFilters = {
		query: searchInput.value.trim().toLowerCase(),
		priority: priorityFilter.value,
		dueDate: dueFilter.value,
	};
	renderBoard();
}

function resetFilters() {
	searchInput.value = "";
	priorityFilter.value = "all";
	dueFilter.value = "";
	activeFilters = {
		query: "",
		priority: "all",
		dueDate: "",
	};
	renderBoard();
}

function toggleTheme() {
	const isDark = !document.body.classList.contains("dark");
	applyTheme(isDark ? "dark" : "light");
	localStorage.setItem(THEME_KEY, isDark ? "dark" : "light");
}

function addTrendingProblemTasks() {
	const existingTitles = new Set(tasks.map((task) => task.title.toLowerCase()));
	const newTasks = [];
	const nextOrderByColumn = {
		todo: nextOrderForColumn("todo"),
		inprogress: nextOrderForColumn("inprogress"),
		done: nextOrderForColumn("done"),
	};

	for (const template of TRENDING_PROBLEM_TEMPLATES) {
		if (existingTitles.has(template.title.toLowerCase())) {
			continue;
		}

		newTasks.push({
			id: createId(),
			title: template.title,
			priority: template.priority,
			column: columnFromPriority(template.priority),
			dueDate: template.dueDate,
			assignee: template.assignee,
			order: nextOrderByColumn[columnFromPriority(template.priority)]++,
			createdAt: Date.now() + newTasks.length,
		});
	}

	if (newTasks.length === 0) {
		return;
	}

	mutateTasks(() => {
		tasks = tasks.concat(newTasks);
		return true;
	});
}

function applyTheme(theme) {
	const dark = theme === "dark";
	document.body.classList.toggle("dark", dark);
	themeToggle.textContent = dark ? "Light Mode" : "Dark Mode";
	themeToggle.setAttribute("aria-pressed", dark ? "true" : "false");
}

function loadTheme() {
	const saved = localStorage.getItem(THEME_KEY);
	return saved === "dark" ? "dark" : "light";
}

function handleDragOver(event) {
	event.preventDefault();
	event.currentTarget.classList.add("over");
}

function handleDragLeave(event) {
	event.currentTarget.classList.remove("over");
}

function handleDrop(event) {
	event.preventDefault();
	const list = event.currentTarget;
	list.classList.remove("over");

	if (!draggedTaskId) {
		return;
	}

	const nextColumn = list.dataset.column;
	if (!COLUMNS.includes(nextColumn)) {
		return;
	}

	const task = tasks.find((item) => item.id === draggedTaskId);
	if (!task) {
		return;
	}

	if (task.column !== nextColumn && isWipLimitReached(nextColumn)) {
		showWipNotice(nextColumn);
		return;
	}

	const beforeTaskId = findDropBeforeTaskId(list, event.clientY, draggedTaskId);

	mutateTasks(() => {
		moveTask(task.id, nextColumn, beforeTaskId);
		return true;
	});
}

function renderBoard() {
	for (const list of lists) {
		list.innerHTML = "";
	}

	const visibleTasks = tasks.filter(matchesFilter);

	for (const column of COLUMNS) {
		const list = document.querySelector(`.task-list[data-column='${column}']`);
		if (!list) {
			continue;
		}

		const columnTasks = visibleTasks
			.filter((task) => task.column === column)
			.sort(sortByOrderThenCreatedAt);

		for (const task of columnTasks) {
			const card = buildTaskCard(task);
			list.appendChild(card);
		}
	}

	updateColumnCounts();
	updateAnalytics();
	updateWipState();
}

function buildTaskCard(task) {
	const card = document.createElement("article");
	const overdue = isOverdue(task);
	const ageDays = getTaskAgeDays(task);
	const slaInfo = getSlaInfo(task, ageDays);

	card.className = "task-card";
	if (overdue) {
		card.classList.add("overdue");
	}
	if (slaInfo.breached) {
		card.classList.add("sla-breached");
	}
	card.draggable = true;
	card.dataset.id = task.id;

	const main = document.createElement("div");
	main.className = "task-card-main";

	const title = document.createElement("p");
	title.className = "task-title";
	title.textContent = task.title;

	const meta = document.createElement("div");
	meta.className = "task-meta";

	meta.appendChild(createChip("priority", normalizePriority(task.priority)));
	meta.appendChild(createChip("age", `Age ${ageDays}d`));
	meta.appendChild(createChip(slaInfo.breached ? "sla-breached" : "sla-ok", slaInfo.label));
	if (task.dueDate) {
		meta.appendChild(createChip("due", `Due ${task.dueDate}`, overdue));
	}
	if (task.assignee) {
		meta.appendChild(createChip("assignee", `@${task.assignee}`));
	}

	main.append(title, meta);

	const actions = document.createElement("div");
	actions.className = "task-actions";

	const edit = document.createElement("button");
	edit.type = "button";
	edit.className = "icon-btn edit-btn";
	edit.dataset.taskId = task.id;
	edit.setAttribute("aria-label", `Edit task: ${task.title}`);
	edit.textContent = "Edit";

	const remove = document.createElement("button");
	remove.type = "button";
	remove.className = "icon-btn delete-btn";
	remove.dataset.taskId = task.id;
	remove.setAttribute("aria-label", `Delete task: ${task.title}`);
	remove.textContent = "Delete";

	actions.append(edit, remove);
	card.append(main, actions);

	card.addEventListener("dragstart", handleDragStart);
	card.addEventListener("dragend", handleDragEnd);

	return card;
}

function createChip(type, text, overdue = false) {
	const chip = document.createElement("span");
	chip.className = `chip ${type}`;
	if (type === "priority") {
		chip.classList.add(`priority-${text.toLowerCase()}`);
	}
	if (type === "due" && overdue) {
		chip.classList.add("overdue");
	}
	chip.textContent = text;
	return chip;
}

function matchesFilter(task) {
	const { query, priority, dueDate } = activeFilters;
	if (priority !== "all" && task.priority !== priority) {
		return false;
	}

	if (dueDate && task.dueDate !== dueDate) {
		return false;
	}

	if (!query) {
		return true;
	}

	const haystack = `${task.title} ${task.assignee || ""}`.toLowerCase();
	return haystack.includes(query);
}

function sortByOrderThenCreatedAt(a, b) {
	const firstOrder = typeof a.order === "number" ? a.order : Number.POSITIVE_INFINITY;
	const secondOrder = typeof b.order === "number" ? b.order : Number.POSITIVE_INFINITY;
	if (firstOrder !== secondOrder) {
		return firstOrder - secondOrder;
	}

	const first = typeof a.createdAt === "number" ? a.createdAt : 0;
	const second = typeof b.createdAt === "number" ? b.createdAt : 0;
	return first - second;
}

function isOverdue(task) {
	if (!task.dueDate || task.column === "done") {
		return false;
	}

	const today = new Date();
	today.setHours(0, 0, 0, 0);

	const due = new Date(task.dueDate);
	due.setHours(0, 0, 0, 0);
	return due < today;
}

function getTaskAgeDays(task) {
	const createdAt = typeof task.createdAt === "number" ? task.createdAt : Date.now();
	const start = new Date(createdAt);
	start.setHours(0, 0, 0, 0);
	const today = new Date();
	today.setHours(0, 0, 0, 0);
	const diffMs = today.getTime() - start.getTime();
	return Math.max(0, Math.floor(diffMs / 86400000));
}

function getSlaInfo(task, ageDays) {
	if (task.column === "done") {
		return { breached: false, label: "SLA Closed" };
	}

	const threshold = SLA_DAYS[task.priority] || SLA_DAYS.medium;
	const breached = ageDays > threshold;
	return {
		breached,
		label: breached ? `SLA Breached (${threshold}d)` : `SLA ${threshold}d`,
	};
}

function normalizePriority(priority) {
	return PRIORITIES.includes(priority) ? priority : "medium";
}

function columnFromPriority(priority) {
	const safePriority = normalizePriority(priority);
	return PRIORITY_TO_COLUMN[safePriority];
}

function priorityFromColumn(column) {
	if (column === "inprogress") {
		return "high";
	}
	if (column === "done") {
		return "low";
	}
	return "medium";
}

function handleDragStart(event) {
	draggedTaskId = event.currentTarget.dataset.id;
	event.currentTarget.classList.add("dragging");
}

function handleDragEnd(event) {
	event.currentTarget.classList.remove("dragging");
	draggedTaskId = null;
	for (const list of lists) {
		list.classList.remove("over");
	}
}

function updateColumnCounts() {
	for (const column of COLUMNS) {
		const count = tasks.filter((task) => task.column === column).length;
		const limit = WIP_LIMITS[column];
		const badge = document.querySelector(`[data-count-for='${column}']`);
		if (badge) {
			badge.textContent = Number.isFinite(limit) ? `${count}/${limit}` : String(count);
		}
	}
}

function updateAnalytics() {
	const total = tasks.length;
	const doneCount = tasks.filter((task) => task.column === "done").length;
	const overdueCount = tasks.filter((task) => isOverdue(task)).length;
	const highCount = tasks.filter((task) => task.priority === "high").length;
	const completion = total > 0 ? Math.round((doneCount / total) * 100) : 0;

	statTotal.textContent = String(total);
	statCompletion.textContent = `${completion}%`;
	statOverdue.textContent = String(overdueCount);
	statHigh.textContent = String(highCount);
}

function updateHistoryButtons() {
	undoActionBtn.disabled = undoStack.length === 0;
	redoActionBtn.disabled = redoStack.length === 0;
}

function undoLastChange() {
	if (undoStack.length === 0) {
		return;
	}

	const previous = undoStack.pop();
	redoStack.push(cloneTasks(tasks));
	tasks = previous;
	saveTasks();
	renderBoard();
	updateHistoryButtons();
}

function redoLastChange() {
	if (redoStack.length === 0) {
		return;
	}

	const next = redoStack.pop();
	undoStack.push(cloneTasks(tasks));
	tasks = next;
	saveTasks();
	renderBoard();
	updateHistoryButtons();
}

function updateWipState() {
	for (const column of COLUMNS) {
		const section = document.querySelector(`.column[data-column='${column}']`);
		if (!section) {
			continue;
		}

		section.classList.toggle("limit-hit", isWipLimitReached(column));
	}
}

function isWipLimitReached(column) {
	const limit = WIP_LIMITS[column];
	if (!Number.isFinite(limit)) {
		return false;
	}

	const count = tasks.filter((task) => task.column === column).length;
	return count >= limit;
}

function showWipNotice(column) {
	const limit = WIP_LIMITS[column];
	if (!Number.isFinite(limit)) {
		return;
	}

	const label = column === "inprogress" ? "In Progress" : column === "todo" ? "To Do" : "Done";
	wipNotice.textContent = `${label} has reached its WIP limit of ${limit}. Move or finish work before adding more.`;
	window.clearTimeout(showWipNotice.timeoutId);
	showWipNotice.timeoutId = window.setTimeout(() => {
		wipNotice.textContent = "";
	}, 2800);
}

function moveTask(taskId, targetColumn, beforeTaskId) {
	const task = tasks.find((item) => item.id === taskId);
	if (!task) {
		return;
	}

	const previousColumn = task.column;
	task.column = targetColumn;
	task.priority = priorityFromColumn(targetColumn);

	const targetColumnTasks = tasks
		.filter((item) => item.column === targetColumn && item.id !== task.id)
		.sort(sortByOrderThenCreatedAt);

	let insertIndex = targetColumnTasks.length;
	if (beforeTaskId) {
		const foundIndex = targetColumnTasks.findIndex((item) => item.id === beforeTaskId);
		if (foundIndex >= 0) {
			insertIndex = foundIndex;
		}
	}

	targetColumnTasks.splice(insertIndex, 0, task);
	targetColumnTasks.forEach((item, index) => {
		item.order = index + 1;
	});

	if (previousColumn !== targetColumn) {
		normalizeColumnOrder(previousColumn);
	}
}

function findDropBeforeTaskId(list, y, draggedId) {
	const cards = Array.from(list.querySelectorAll(".task-card:not(.dragging)"));
	for (const card of cards) {
		if (card.dataset.id === draggedId) {
			continue;
		}
		const box = card.getBoundingClientRect();
		if (y < box.top + box.height / 2) {
			return card.dataset.id;
		}
	}
	return null;
}

function nextOrderForColumn(column) {
	const highest = tasks
		.filter((task) => task.column === column)
		.reduce((max, task) => Math.max(max, typeof task.order === "number" && Number.isFinite(task.order) ? task.order : 0), 0);
	return highest + 1;
}

function normalizeColumnOrder(column) {
	const ordered = tasks
		.filter((task) => task.column === column)
		.sort(sortByOrderThenCreatedAt);

	ordered.forEach((task, index) => {
		task.order = index + 1;
	});
}

function mutateTasks(action) {
	const before = cloneTasks(tasks);
	withOptionalTransition(() => {
		const changed = action();
		if (!changed) {
			return;
		}

		undoStack.push(before);
		if (undoStack.length > HISTORY_LIMIT) {
			undoStack.shift();
		}
		redoStack = [];
		saveTasks();
		renderBoard();
		updateHistoryButtons();
	});
}

function withOptionalTransition(action) {
	if (document.startViewTransition) {
		document.startViewTransition(action);
	} else {
		action();
	}
}

function cloneTasks(value) {
	return JSON.parse(JSON.stringify(value));
}

function loadTasks() {
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		if (!raw) {
			return getSeedTasks();
		}

		const parsed = JSON.parse(raw);
		if (!Array.isArray(parsed)) {
			return getSeedTasks();
		}

		const safeTasks = parsed
			.map(normalizeTask)
			.filter(Boolean);

		return safeTasks.length > 0 ? safeTasks : getSeedTasks();
	} catch {
		return getSeedTasks();
	}
}

function normalizeTask(task) {
	if (!task || typeof task.id !== "string" || typeof task.title !== "string") {
		return null;
	}

	if (!COLUMNS.includes(task.column)) {
		return null;
	}

	const safePriority = normalizePriority(task.priority);

	return {
		id: task.id,
		title: task.title.trim(),
		column: columnFromPriority(safePriority),
		priority: safePriority,
		dueDate: typeof task.dueDate === "string" ? task.dueDate : "",
		assignee: typeof task.assignee === "string" ? task.assignee : "",
		order: typeof task.order === "number" && Number.isFinite(task.order) ? task.order : 0,
		createdAt: typeof task.createdAt === "number" ? task.createdAt : Date.now(),
	};
}

function saveTasks() {
	localStorage.setItem(STORAGE_KEY, JSON.stringify(tasks));
}

function createId() {
	if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
		return crypto.randomUUID();
	}
	return `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
}

function isoDateFromToday(offsetDays) {
	const value = new Date();
	value.setDate(value.getDate() + offsetDays);
	const year = value.getFullYear();
	const month = String(value.getMonth() + 1).padStart(2, "0");
	const day = String(value.getDate()).padStart(2, "0");
	return `${year}-${month}-${day}`;
}

function getSeedTasks() {
	return [
		{
			id: createId(),
			title: "Design board layout",
			column: "todo",
			priority: "medium",
			dueDate: "",
			assignee: "Anika",
			order: 1,
			createdAt: Date.now() - 60000,
		},
		{
			id: createId(),
			title: "Implement drag and drop",
			column: "inprogress",
			priority: "high",
			dueDate: "",
			assignee: "Karan",
			order: 1,
			createdAt: Date.now() - 30000,
		},
		{
			id: createId(),
			title: "Review completed stories",
			column: "done",
			priority: "low",
			dueDate: "",
			assignee: "Leah",
			order: 1,
			createdAt: Date.now(),
		},
	];
}
