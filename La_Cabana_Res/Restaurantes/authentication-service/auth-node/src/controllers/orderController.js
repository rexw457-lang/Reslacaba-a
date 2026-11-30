import Order from "../models/Order.js";
import MenuItem from "../models/MenuItem.js";
import Table from "../models/Table.js";

const INCLUDED_FREE_TORTILLAS_LABEL = "Tortillas";
const INCLUDED_FREE_TOSTADAS_LABEL = "Tostadas de ceviche";
const BEVERAGE_CATEGORY_KEYWORDS = ["bebidas", "postres"];
const BEVERAGE_NAME_KEYWORDS = ["tortilla", "tortillas", "tostada", "tostadas"];
const CEVICHE_KEYWORD = "ceviche";
const FOUR_TORTILLAS_KEYWORDS = ["pechuga", "alita"];
const DEFAULT_TORTILLAS_PER_MAIN_COURSE = 5;
const REDUCED_TORTILLAS_PER_MAIN_COURSE = 4;

const normalizeStatus = (status) => {
    if (!status) return "Pendiente";
    const value = String(status).trim().toLowerCase();

    if (value === "pendiente") return "Pendiente";
    if (["preparando", "preparacion", "preparación"].includes(value)) return "Preparando";
    if (["entregado", "completado", "completada"].includes(value)) return "Entregado";
    if (["cancelado", "cancelada"].includes(value)) return "Cancelado";

    return null;
};

const normalizePartSection = (section) => {
    if (!section) return null;
    const value = String(section).trim().toLowerCase();
    if (value === "drink" || value === "drinks" || value === "bebidas") return "drink";
    if (value === "kitchen" || value === "cocina") return "kitchen";
    return null;
};

const isDrinkItemFromMenu = (menuItem) => {
    if (!menuItem) return false;
    const category = String(menuItem.category || "").toLowerCase();
    const name = String(menuItem.name || "").toLowerCase();

    return BEVERAGE_CATEGORY_KEYWORDS.some((keyword) => category.includes(keyword)) ||
        BEVERAGE_NAME_KEYWORDS.some((keyword) => name.includes(keyword));
};

const isIncludedFreeItem = (item) => {
    const label = String(item?.label || "").toLowerCase();
    return item?.isIncluded || label.includes("tortilla") || label.includes("tostada");
};

const isDrinkOrderItem = (item) => {
    if (!item) return false;
    // Igual que en el frontend (Orders.jsx -> isDrinkItem): los items incluidos (tortillas de
    // cortesía) se sirven/imprimen en Bebidas, salvo los marcados hideInBebidas (tostadas).
    if (item.isIncluded) return !item.hideInBebidas;
    if (item.isDrinkItem) return true;
    const label = String(item?.label || "").toLowerCase();
    if (item?.menuItem && (label.includes("tortilla") || label.includes("tostada"))) return true;
    return isDrinkItemFromMenu(item.menuItem);
};

const isCevicheItem = (menuItem) => !!menuItem && String(menuItem.name || "").toLowerCase().includes(CEVICHE_KEYWORD);
const isMainCourseItem = (menuItem) => {
    if (!menuItem) return false;
    const category = String(menuItem.category || "").toLowerCase();
    const name = String(menuItem.name || "").toLowerCase();
    return category.includes("platos fuertes") && !name.includes(CEVICHE_KEYWORD);
};

const getTortillasPerMainCourse = (name) => {
    const lowerName = String(name || "").toLowerCase();
    return FOUR_TORTILLAS_KEYWORDS.some((keyword) => lowerName.includes(keyword))
        ? REDUCED_TORTILLAS_PER_MAIN_COURSE
        : DEFAULT_TORTILLAS_PER_MAIN_COURSE;
};

// Los platos fuertes llevan 5 tortillas por unidad, excepto pechugas y alitas
// (4). Los ceviches se excluyen porque llevan tostadas.
// Lo ya entregado se conserva; si después sube la cantidad, solo se agrega la
// diferencia como pendiente.
const ensureIncludedFreeItemsForOrder = ({ items, existingDeliveredIncludedItems = [] }) => {
    const totalTortillas = items.reduce((sum, it) => {
        const menuItem = it.menuItemDoc || it.menuItem;
        if (!isMainCourseItem(menuItem)) return sum;
        return sum + (Number(it.quantity) || 0) * getTortillasPerMainCourse(menuItem.name);
    }, 0);
    const cevicheQuantity = items
        .filter((it) => isCevicheItem(it.menuItemDoc || it.menuItem))
        .reduce((sum, it) => sum + (Number(it.quantity) || 0), 0);

    const preserved = existingDeliveredIncludedItems.map((it) => ({
        label: String(it.label || "").toLowerCase().includes("tortilla")
            ? INCLUDED_FREE_TORTILLAS_LABEL
            : it.label,
        quantity: it.quantity,
        price: it.price,
        observations: it.observations || "",
        delivered: true,
        isIncluded: true,
        hideInBebidas: Boolean(it.hideInBebidas),
    }));
    const preservedTortillasQuantity = preserved
        .filter((it) => it.label === INCLUDED_FREE_TORTILLAS_LABEL)
        .reduce((sum, it) => sum + (Number(it.quantity) || 0), 0);

    const preservedQuantityOf = (label) => preserved
        .filter((it) => it.label === label)
        .reduce((sum, it) => sum + (Number(it.quantity) || 0), 0);

    const includedItems = preserved.filter((it) => it.label !== INCLUDED_FREE_TORTILLAS_LABEL);
    if (preservedTortillasQuantity > 0) {
        includedItems.push({
            label: INCLUDED_FREE_TORTILLAS_LABEL,
            quantity: preservedTortillasQuantity,
            price: 0,
            observations: "",
            delivered: true,
            isIncluded: true,
            hideInBebidas: false,
        });
    }

    [
        { label: INCLUDED_FREE_TORTILLAS_LABEL, required: totalTortillas, hideInBebidas: false },
        { label: INCLUDED_FREE_TOSTADAS_LABEL, required: cevicheQuantity, hideInBebidas: true },
    ].forEach(({ label, required, hideInBebidas }) => {
        const missing = required - preservedQuantityOf(label);
        if (missing > 0) {
            includedItems.push({
                label,
                quantity: missing,
                price: 0,
                observations: "",
                delivered: false,
                isIncluded: true,
                hideInBebidas,
            });
        }
    });

    return includedItems;
};

const normalizeOrderResponse = (order) => {
    if (!order) return order;
    const response = order.toObject ? order.toObject() : { ...order };
    if (response.drinkStatus == null) response.drinkStatus = "Pendiente";
    if (response.kitchenStatus == null) response.kitchenStatus = "Pendiente";
    if (!response.status) response.status = "Pendiente";
    // Ensure legacy included items have hideInBebidas set correctly
    if (Array.isArray(response.items)) {
        response.items = response.items.map((it) => {
            const item = { ...it };
            if (item.isIncluded && item.hideInBebidas == null) {
                const label = String(item.label || '').toLowerCase();
                item.hideInBebidas = label.includes('tostada');
            }
            return item;
        });
    }
    return response;
};

const makeOrderNumber = () => `PED-${Date.now().toString().slice(-6)}`;
// Reintento con número aleatorio si el número basado en la hora ya existe (campo unique).
const makeRandomOrderNumber = () => `PED-${Math.floor(100000 + Math.random() * 900000)}`;
const isDuplicateKeyError = (error) => error?.code === 11000;

// Una mesa solo puede tener un pedido activo (Pendiente/Preparando) a la vez.
const tableHasActiveOrder = (tableId, excludeOrderId) => Order.exists({
    table: tableId,
    status: { $nin: ["Entregado", "Cancelado"] },
    ...(excludeOrderId ? { _id: { $ne: excludeOrderId } } : {}),
});
const populateOrder = (query) => query.populate({ path: "table", select: "number status name" }).populate({ path: "items.menuItem", select: "name category price image available" });

export const createOrder = async (req, res) => {
    try {
        const { table, items, observations, isToGo, waiter } = req.body;

        if (!Array.isArray(items) || items.length === 0) {
            return res.status(400).json({ error: "Debe enviar al menos un platillo en el pedido." });
        }

        if (table) {
            const existingTable = await Table.findOne({ _id: table, isDeleted: { $ne: true } });
            if (!existingTable) {
                return res.status(404).json({ error: "Mesa no encontrada" });
            }
            if (await tableHasActiveOrder(table)) {
                return res.status(409).json({ error: "Esa mesa ya tiene un pedido activo. Debe entregarse o cancelarse antes de agregar uno nuevo." });
            }
        }

        let total = 0;
        const detailedItems = await Promise.all(items.map(async (item) => {
            if (!item.menuItem || !Number.isFinite(Number(item.quantity)) || Number(item.quantity) < 1) {
                throw new Error("Cada platillo debe tener un ID válido y una cantidad mayor a cero.");
            }

            const menuItem = await MenuItem.findOne({ _id: item.menuItem, isDeleted: { $ne: true }, available: { $ne: false } });
            if (!menuItem) {
                throw new Error("Uno o más platillos no están disponibles en el catálogo.");
            }

            const quantity = Number(item.quantity);
            const subtotal = menuItem.price * quantity;
            total += subtotal;

            return {
                menuItem: menuItem._id,
                menuItemDoc: menuItem,
                quantity,
                price: menuItem.price,
                observations: item.observations?.trim() || "",
                delivered: false,
                isDrinkItem: isDrinkOrderItem({ menuItem }),
            };
        }));

        const explicitOrderItems = detailedItems.map(({ menuItemDoc, ...item }) => item);
        const includedItems = ensureIncludedFreeItemsForOrder({ items: detailedItems });
        const orderItems = [...explicitOrderItems, ...includedItems];

        const hasDrinkPending = orderItems.some((item) => (item.isDrinkItem || isDrinkOrderItem(item)) && !item.delivered);
        const hasKitchenPending = orderItems.some((item) => !(item.isDrinkItem || isDrinkOrderItem(item)) && !item.delivered);

        const buildOrder = (orderNumber) => new Order({
            orderNumber,
            table: table || undefined,
            items: orderItems,
            observations: observations?.trim() || "",
            // Sin mesa => necesariamente es para llevar.
            isToGo: Boolean(isToGo) || !table,
            waiter: typeof waiter === "string" ? waiter.trim() : "",
            total,
            drinkStatus: hasDrinkPending ? "Pendiente" : "Entregado",
            kitchenStatus: hasKitchenPending ? "Pendiente" : "Entregado",
            status: "Pendiente",
        });

        let order;
        for (let attempt = 0; attempt < 5; attempt += 1) {
            order = buildOrder(attempt === 0 ? makeOrderNumber() : makeRandomOrderNumber());
            try {
                await order.save();
                break;
            } catch (saveError) {
                if (!isDuplicateKeyError(saveError) || attempt === 4) throw saveError;
            }
        }

        if (table) {
            await Table.findByIdAndUpdate(table, { status: "no disponible" });
        }

        const populatedOrder = await populateOrder(Order.findById(order._id)).exec();
        res.status(201).json(populatedOrder);
    } catch (error) {
        res.status(400).json({ error: error.message });
    }
};

export const updateStatus = async (req, res) => {
    try {
        const { status } = req.body;
        const normalizedStatus = normalizeStatus(status);

        if (!normalizedStatus) {
            return res.status(400).json({ error: "Estado no válido. Usa: Pendiente, Preparando, Entregado o Cancelado." });
        }

        const order = await Order.findById(req.params.id);
        if (!order) {
            return res.status(404).json({ error: "Pedido no encontrado." });
        }

        // Marcar el pedido completo como "Entregado" ya NO exige que cocina y
        // bebidas estén entregadas: se fuerzan ambas partes y todos los ítems
        // como entregados para dejar el pedido consistente (y liberar la mesa).
        const update = { status: normalizedStatus };
        if (normalizedStatus === "Entregado") {
            update.drinkStatus = "Entregado";
            update.kitchenStatus = "Entregado";
            update.items = order.items.map((it) => ({ ...it.toObject(), delivered: true }));
        }

        const updated = await populateOrder(
            Order.findByIdAndUpdate(req.params.id, update, { new: true }),
        ).exec();

        if (order.table) {
            if (normalizedStatus === "Entregado" || normalizedStatus === "Cancelado") {
                await releaseTableIfFree(order.table);
            } else {
                // Si el pedido se reabre (Pendiente/Preparando) la mesa vuelve a estar ocupada.
                await Table.findByIdAndUpdate(order.table, { status: "no disponible" });
            }
        }

        res.json(normalizeOrderResponse(updated));
    } catch (error) {
        res.status(400).json({ error: error.message });
    }
};

export const updatePartStatus = async (req, res) => {
    try {
        const { section, status } = req.body;
        const normalizedSection = normalizePartSection(section);
        const normalizedStatus = normalizeStatus(status);

        if (!normalizedSection) {
            return res.status(400).json({ error: "Sección inválida. Usa: drink o kitchen." });
        }

        if (!normalizedStatus || normalizedStatus === "Cancelado" || normalizedStatus === "Preparando") {
            return res.status(400).json({ error: "Estado no válido para la sección. Usa: Pendiente o Entregado." });
        }

        const field = normalizedSection === "drink" ? "drinkStatus" : "kitchenStatus";

        // Load order with items.menuItem to decide which items to mark delivered
        const orderDoc = await Order.findById(req.params.id).populate('items.menuItem');
        if (!orderDoc) {
            return res.status(404).json({ error: "Pedido no encontrado." });
        }

        orderDoc[field] = normalizedStatus;


        if (normalizedStatus === 'Entregado') {
            // Mark corresponding items as delivered
            orderDoc.items.forEach((it) => {
                const drink = isDrinkOrderItem(it);
                if ((normalizedSection === 'drink' && drink) || (normalizedSection === 'kitchen' && !drink)) {
                    it.delivered = true;
                }
            });
        }

        await orderDoc.save();

        const order = await populateOrder(Order.findById(req.params.id)).exec();
        res.json(normalizeOrderResponse(order));
    } catch (error) {
        res.status(400).json({ error: error.message });
    }
};

export const getOrders = async (req, res) => {
    try {
        const orders = await populateOrder(Order.find().sort({ createdAt: -1 })).exec();
        res.json(orders.map(normalizeOrderResponse));
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

export const getOrderById = async (req, res) => {
    try {
        const order = await populateOrder(Order.findById(req.params.id)).exec();
        if (!order) {
            return res.status(404).json({ error: "Pedido no encontrado." });
        }

        res.json(normalizeOrderResponse(order));
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

export const getOrderHistory = async (req, res) => {
    try {
        const { status } = req.query;
        const normalizedStatus = normalizeStatus(status);
        const filter = normalizedStatus ? { status: normalizedStatus } : {};

        const orders = await populateOrder(Order.find(filter).sort({ createdAt: -1 })).exec();
        res.json(orders.map(normalizeOrderResponse));
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

export const updateOrderItems = async (req, res) => {
    try {
        const { items, waiter } = req.body;

        if (!Array.isArray(items) || items.length === 0) {
            return res.status(400).json({ error: 'Debe enviar al menos un platillo para actualizar.' });
        }

        const existingOrder = await Order.findById(req.params.id).populate('items.menuItem');
        if (!existingOrder) {
            return res.status(404).json({ error: 'Pedido no encontrado.' });
        }

        const existingDeliveredIncludedItems = existingOrder.items
            .filter((it) => it.delivered && isIncludedFreeItem(it))
            .map((it) => ({
                label: it.label,
                quantity: it.quantity,
                price: it.price,
                observations: it.observations || '',
                delivered: true,
                isIncluded: true,
                hideInBebidas: Boolean(it.hideInBebidas),
            }));

        let total = 0;
        const detailedItems = await Promise.all(items.map(async (item) => {
            const quantity = Number(item.quantity);
            if (!Number.isFinite(quantity) || quantity < 1) {
                throw new Error('Cada platillo debe tener una cantidad mayor a cero.');
            }

            if (item.isIncluded) {
                const label = String(item.label || '').trim();
                if (!label) {
                    throw new Error('Cada item incluido debe tener una etiqueta.');
                }

                if (Number(item.price || 0) !== 0) {
                    throw new Error('Los items incluidos deben tener precio 0.');
                }

                return {
                    menuItem: undefined,
                    label,
                    quantity,
                    price: 0,
                    observations: String(item.observations || '').trim(),
                    delivered: Boolean(item.delivered),
                    isIncluded: true,
                };
            }

            if (!item.menuItem) {
                throw new Error('Cada platillo debe tener un ID válido.');
            }

            const menuItem = await MenuItem.findOne({ _id: item.menuItem, isDeleted: { $ne: true }, available: { $ne: false } });
            if (!menuItem) {
                throw new Error('Uno o más platillos no están disponibles en el catálogo.');
            }

            const subtotal = menuItem.price * quantity;
            total += subtotal;

            return {
                menuItem: menuItem._id,
                menuItemDoc: menuItem,
                quantity,
                price: menuItem.price,
                observations: String(item.observations || '').trim(),
                delivered: Boolean(item.delivered),
                isIncluded: false,
                isDrinkItem: isDrinkItemFromMenu(menuItem),
            };
        }));

        const explicitItems = detailedItems.filter((it) => !it.isIncluded);
        const includedItems = ensureIncludedFreeItemsForOrder({
            items: detailedItems,
            existingDeliveredIncludedItems,
        });

        const mappedItems = [
            ...explicitItems.map((entry) => ({
                menuItem: entry.menuItem,
                quantity: entry.quantity,
                price: entry.price,
                observations: entry.observations || '',
                delivered: entry.delivered,
                isIncluded: false,
                isDrinkItem: entry.isDrinkItem,
            })),
            ...includedItems,
        ];

        const remainingDrinkPending = mappedItems.some((it) => (it.isDrinkItem || isDrinkOrderItem(it)) && !it.delivered);
        const remainingKitchenPending = mappedItems.some((it) => !(it.isDrinkItem || isDrinkOrderItem(it)) && !it.delivered);

        const updates = {
            items: mappedItems,
            total,
            drinkStatus: remainingDrinkPending ? 'Pendiente' : 'Entregado',
            kitchenStatus: remainingKitchenPending ? 'Pendiente' : 'Entregado',
        };
        if (typeof waiter === 'string') updates.waiter = waiter.trim();
        // Si se agregan platillos pendientes a un pedido ya entregado, vuelve a quedar activo.
        const reopened = existingOrder.status === 'Entregado' && (remainingDrinkPending || remainingKitchenPending);
        if (reopened) updates.status = 'Pendiente';

        const order = await populateOrder(
            Order.findByIdAndUpdate(req.params.id, updates, { new: true })
        ).exec();

        if (reopened && existingOrder.table) {
            await Table.findByIdAndUpdate(existingOrder.table, { status: 'no disponible' });
        }

        res.json(normalizeOrderResponse(order));
    } catch (error) {
        res.status(400).json({ error: error.message });
    }
};

// Libera la mesa de un pedido si ya no le quedan pedidos activos.
const releaseTableIfFree = async (tableId) => {
    if (!tableId) return;
    const stillActive = await Order.exists({
        table: tableId,
        status: { $nin: ["Entregado", "Cancelado"] },
    });
    if (!stillActive) {
        await Table.findByIdAndUpdate(tableId, { status: "disponible" });
    }
};

export const deleteOrder = async (req, res) => {
    try {
        const order = await Order.findById(req.params.id);
        if (!order) {
            return res.status(404).json({ error: "Pedido no encontrado." });
        }

        const tableId = order.table;
        await Order.findByIdAndDelete(req.params.id);
        await releaseTableIfFree(tableId);

        res.json({ message: "Pedido eliminado correctamente.", _id: req.params.id });
    } catch (error) {
        res.status(400).json({ error: error.message });
    }
};

export const deleteOrdersByDay = async (req, res) => {
    try {
        const start = new Date(req.query.start);
        const end = new Date(req.query.end);
        if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start >= end) {
            return res.status(400).json({ error: "Rango de fechas inválido." });
        }

        const filter = { createdAt: { $gte: start, $lt: end } };
        const tables = await Order.distinct("table", filter);
        const result = await Order.deleteMany(filter);
        for (const tableId of tables) await releaseTableIfFree(tableId);

        res.json({ message: "Día eliminado correctamente.", deletedCount: result.deletedCount });
    } catch (error) {
        res.status(400).json({ error: error.message });
    }
};

export const deleteAllOrders = async (req, res) => {
    try {
        if (String(req.query.confirm) !== "true") {
            return res.status(400).json({ error: "Falta la confirmación para borrar todo el historial." });
        }

        const tables = await Order.distinct("table");
        const result = await Order.deleteMany({});
        for (const tableId of tables) await releaseTableIfFree(tableId);

        res.json({ message: "Historial eliminado correctamente.", deletedCount: result.deletedCount });
    } catch (error) {
        res.status(400).json({ error: error.message });
    }
};

// Sumar/restar una unidad ({ delta: 1 | -1 }) o quitar un platillo ({ remove: true }).
export const adjustOrderItem = async (req, res) => {
    try {
        const { delta, remove } = req.body || {};
        const order = await Order.findById(req.params.id).populate("items.menuItem");
        if (!order) {
            return res.status(404).json({ error: "Pedido no encontrado." });
        }

        const item = order.items.id(req.params.itemId);
        if (!item) {
            return res.status(404).json({ error: "Platillo no encontrado en el pedido." });
        }
        if (item.isIncluded) {
            return res.status(400).json({ error: "Los items incluidos no se pueden modificar." });
        }

        if (remove) {
            const explicitCount = order.items.filter((it) => !it.isIncluded).length;
            if (explicitCount <= 1) {
                return res.status(400).json({ error: "No se puede quitar el último platillo. Cancela el pedido completo." });
            }
            item.deleteOne();
        } else {
            const step = Number(delta);
            if (!Number.isFinite(step) || step === 0) {
                return res.status(400).json({ error: "Cambio de cantidad inválido." });
            }
            const nextQuantity = Number(item.quantity) + step;
            if (nextQuantity < 1) {
                return res.status(400).json({ error: "La cantidad mínima es 1. Usa quitar platillo." });
            }
            item.quantity = nextQuantity;
            // Si se suma una unidad, esa unidad nueva aún está pendiente de entregar.
            if (step > 0) item.delivered = false;
        }

        // Recalcula tortillas/tostadas incluidas según los platillos que quedaron.
        const explicitDocs = order.items.filter((it) => !it.isIncluded);
        const deliveredIncluded = order.items
            .filter((it) => it.isIncluded && it.delivered)
            .map((it) => ({
                label: it.label,
                quantity: it.quantity,
                price: it.price,
                observations: it.observations || "",
                hideInBebidas: Boolean(it.hideInBebidas),
            }));
        const includedItems = ensureIncludedFreeItemsForOrder({
            items: explicitDocs.map((it) => ({ menuItemDoc: it.menuItem, quantity: it.quantity })),
            existingDeliveredIncludedItems: deliveredIncluded,
        });
        order.items = [...explicitDocs, ...includedItems];

        order.total = order.items
            .filter((it) => !it.isIncluded)
            .reduce((sum, it) => sum + Number(it.price || 0) * Number(it.quantity || 0), 0);

        const hasDrinkPending = order.items.some((it) => isDrinkOrderItem(it) && !it.delivered);
        const hasKitchenPending = order.items.some((it) => !isDrinkOrderItem(it) && !it.delivered);
        order.drinkStatus = hasDrinkPending ? "Pendiente" : "Entregado";
        order.kitchenStatus = hasKitchenPending ? "Pendiente" : "Entregado";

        await order.save();

        const populated = await populateOrder(Order.findById(order._id)).exec();
        res.json(normalizeOrderResponse(populated));
    } catch (error) {
        res.status(400).json({ error: error.message });
    }
};