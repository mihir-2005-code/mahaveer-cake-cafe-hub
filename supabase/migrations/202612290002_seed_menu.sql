-- ============================================================================
-- Mahaveer Cake & Cafe Hub — Phase 1: Seed Data
-- Exact 11 categories, 59 menu items, 17 variants & store settings
-- Safe to re-run (idempotent ON CONFLICT clauses)
-- ============================================================================

insert into public.store_settings (
  id, upi_enabled, upi_id, upi_payee_name, free_treat_threshold, free_treat_options, is_accepting_orders
) values (
  1, false, null, 'Mahaveer Cake & Cafe Hub', 999, array['Cold Cappuccino', 'Choco Lava'], true
)
on conflict (id) do nothing;

-- Categories (11)
insert into public.categories (name, slug, sort_order) values
  ('Pizza',              'pizza',         1),
  ('Burgers',            'burger',        2),
  ('Sandwiches',         'sandwich',      3),
  ('Pasta & Bread',      'pasta-bread',   4),
  ('Desserts',           'dessert',       5),
  ('Coffee',             'coffee',        6),
  ('Mocktails & Shakes', 'drinks',        7),
  ('Fresh Juice',        'fresh-juice',   8),
  ('Ice-Cream',          'ice-cream',     9),
  ('Cookies',            'cookies',      10),
  ('Combos',             'combos',       11)
on conflict (slug) do update set
  name = excluded.name,
  sort_order = excluded.sort_order;

-- Products (59 items)
with cat as (select id, slug from public.categories)
insert into public.products (
  category_id, sku, name, description, price, image_url, badge,
  is_vegetarian, is_available, allow_extra_cheese, extra_cheese_price, sort_order
)
select
  cat.id, v.sku, v.name, v.description, v.price, v.image_url, v.badge,
  v.is_veg, true, v.allow_cheese, v.cheese_price, v.sort_order
from (values
  -- Pizza (default price = Medium)
  ('pizza', 'pizza-margherita', 'Margherita Pizza', 'Classic tomato basil sauce topped with generous melted mozzarella cheese.', 190, 'assets/cafe-pizza.jpg', null, true, false, 0, 1),
  ('pizza', 'pizza-paneer', 'Paneer Pizza', 'Spiced soft paneer cubes, crunchy capsicum, onion & bubbling cheese.', 270, 'assets/cafe-pizza.jpg', 'Bestseller', true, false, 0, 2),
  ('pizza', 'pizza-mushroom', 'Mushroom Pizza', 'Savory sautéed mushrooms, herbs, olives & golden mozzarella.', 270, 'assets/cafe-pizza.jpg', null, true, false, 0, 3),
  ('pizza', 'pizza-veg-spl', 'Veg. Special Pizza', 'Loaded house-special garden veggies, paneer, corn, mushroom & extra cheese.', 370, 'assets/cafe-pizza.jpg', 'Chef Special', true, false, 0, 4),
  ('pizza', 'pizza-chicken', 'Chicken Pizza', 'Juicy seasoned chicken chunks, crisp veggies & rich baked mozzarella.', 390, 'assets/cafe-pizza.jpg', 'Popular', false, false, 0, 5),

  -- Burgers (+ Extra Cheese ₹10)
  ('burger', 'burger-veg', 'Veg Burger', 'Crispy golden veg patty with fresh lettuce, onion & creamy house sauce.', 50, null, null, true, true, 10, 1),
  ('burger', 'burger-paneer', 'Paneer Burger', 'Crisp spiced paneer fillet layered in a toasted soft cafe bun.', 60, null, 'Popular', true, true, 10, 2),
  ('burger', 'burger-mushroom', 'Mushroom Burger', 'Herb-seasoned mushroom filling with tangy sauce & crisp veggies.', 60, null, null, true, true, 10, 3),
  ('burger', 'burger-pizza', 'Burger Pizza', 'Oven-baked bun stuffed with pizza sauce, veggies, herbs & gooey cheese.', 70, null, 'Fusion Hit', true, true, 10, 4),
  ('burger', 'burger-chicken', 'Chicken Burger', 'Tender crispy chicken patty topped with slaw, mayo & toasted bun.', 80, null, 'Bestseller', false, true, 10, 5),

  -- Sandwiches (+ Extra Cheese ₹10)
  ('sandwich', 'sandwich-veg', 'Veg Sandwich', 'Toasted cafe sandwich packed with fresh garden veggies & green chutney.', 50, null, null, true, true, 10, 1),
  ('sandwich', 'sandwich-paneer', 'Paneer Sandwich', 'Grilled bread layered with masala paneer, capsicum & spiced mayo.', 70, null, null, true, true, 10, 2),
  ('sandwich', 'sandwich-chicken', 'Chicken Sandwich', 'Hearty toasted sandwich stuffed with shredded herb-spiced chicken.', 80, null, null, false, true, 10, 3),

  -- Pasta & Bread
  ('pasta-bread', 'puff-paneer-mushroom', 'Paneer / Mushroom Puff', 'Flaky warm baked pastry stuffed with spiced paneer or mushroom filling.', 40, null, null, true, false, 0, 1),
  ('pasta-bread', 'puff-chicken', 'Chicken Puff', 'Golden crisp puff pastry filled with peppered savoury chicken.', 50, null, null, false, false, 0, 2),
  ('pasta-bread', 'hotdog-paneer', 'Paneer Hot Dog', 'Soft baked roll loaded with grilled paneer, onion & zesty sauces.', 60, null, null, true, false, 0, 3),
  ('pasta-bread', 'hotdog-chicken', 'Chicken Hot Dog', 'Warm glazed bun filled with juicy chicken sausage & signature drizzle.', 70, null, null, false, false, 0, 4),
  ('pasta-bread', 'wrap-paneer', 'Paneer Wrap', 'Griddled tortilla rolled with tandoori-style paneer, salad & creamy dip.', 80, null, null, true, false, 0, 5),
  ('pasta-bread', 'wrap-chicken', 'Chicken Wrap', 'Toasted wrap packed with juicy seasoned chicken & crunchy veggies.', 90, null, null, false, false, 0, 6),
  ('pasta-bread', 'bread-cheese-garlic', 'Cheese Garlic Bread', 'Warm garlicky buttered bread finished with melted oregano mozzarella.', 70, null, 'Favourite', true, false, 0, 7),
  ('pasta-bread', 'bread-stuffed-garlic', 'Stuffed Garlic Bread', 'Golden baked garlic bread stuffed with sweet corn, veggies & gooey cheese.', 90, null, null, true, false, 0, 8),
  ('pasta-bread', 'bread-toast', 'Bread Toast', 'Crisp cafe-style buttered toast — light companion for hot coffee.', 40, null, null, true, false, 0, 9),
  ('pasta-bread', 'bread-zingy-parcel', 'Zingy Parcel', 'Baked spiced bread parcel bursting with tangy harissa-style sauce & paneer.', 100, null, 'Must Try', true, false, 0, 10),
  ('pasta-bread', 'pasta-white-red', 'Pasta', 'Creamy Alfredo white sauce or tangy herb-tomato red sauce with veggies.', 100, null, null, true, false, 0, 11),

  -- Desserts
  ('dessert', 'dessert-chocolava', 'Choco Lava', 'Warm chocolate cake with a rich, molten dark chocolate centre.', 80, null, 'Bestseller', true, false, 0, 1),
  ('dessert', 'dessert-brownie', 'Choco Brownie', 'Dense, fudgy baked cocoa brownie with a delicate crackled top.', 50, null, null, true, false, 0, 2),
  ('dessert', 'dessert-fruit-custard', 'Fruit Custard', 'Chilled velvety vanilla custard folded with fresh seasonal fruits.', 40, null, null, true, false, 0, 3),

  -- Coffee
  ('coffee', 'coffee-filter', 'Filter Coffee', 'Strong, aromatic traditional hot filter brew — classic daily pick-me-up.', 15, 'assets/cafe-coffee.jpg', null, true, false, 0, 1),
  ('coffee', 'coffee-latte-hot', 'Latte Coffee (Hot)', 'Smooth espresso gently balanced with steamed frothy milk.', 30, 'assets/cafe-coffee.jpg', null, true, false, 0, 2),
  ('coffee', 'coffee-cappuccino-hot', 'Cappuccino (Hot)', 'Rich roasted espresso crowned with thick, velvety milk foam.', 30, 'assets/cafe-coffee.jpg', null, true, false, 0, 3),
  ('coffee', 'coffee-cappuccino-cold', 'Cappuccino (Cold)', 'Chilled frothy espresso blended icy smooth with cocoa dusting.', 50, 'assets/cafe-coffee.jpg', 'Popular', true, false, 0, 4),

  -- Mocktails & Shakes
  ('drinks', 'drink-virgin-mocktail', 'Virgin Mocktail', 'Sparkling mint, lime & chilled citrus refresher.', 50, null, null, true, false, 0, 1),
  ('drinks', 'drink-blue-lagoon', 'Blue Lagoon Mocktail', 'Zesty electric-blue curacao citrus cooler over crushed ice.', 50, null, 'Refreshing', true, false, 0, 2),
  ('drinks', 'drink-green-apple', 'Green Apple Mocktail', 'Crisp tart green apple fizz finished with mint leaves.', 50, null, null, true, false, 0, 3),
  ('drinks', 'drink-watermelon', 'Watermelon Mocktail', 'Sweet, cooling watermelon refresher with a splash of lime.', 50, null, null, true, false, 0, 4),
  ('drinks', 'drink-oreo-shake', 'Oreo Shake', 'Thick creamy milkshake blended with crushed Oreo cookies.', 70, null, 'Favourite', true, false, 0, 5),
  ('drinks', 'drink-cold-coffee-shake', 'Cold Coffee Shake', 'Indulgent chilled coffee shake blended thick with rich cream.', 70, null, null, true, false, 0, 6),
  ('drinks', 'drink-chocolate-shake', 'Chocolate Shake', 'Velvety dark cocoa shake topped with luscious chocolate swirl.', 70, null, null, true, false, 0, 7),
  ('drinks', 'drink-strawberry-shake', 'Strawberry Shake', 'Sweet, creamy strawberry milkshake blended chilled to order.', 70, null, null, true, false, 0, 8),
  ('drinks', 'drink-black-currant-shake', 'Black Currant Shake', 'Rich berry-forward thick shake with luscious black currant notes.', 70, null, null, true, false, 0, 9),

  -- Fresh Juice
  ('fresh-juice', 'juice-apple', 'Apple Juice', 'Freshly pressed crisp apple juice served chilled.', 40, null, null, true, false, 0, 1),
  ('fresh-juice', 'juice-grape', 'Grape Juice', 'Naturally sweet dark grape refresher.', 40, null, null, true, false, 0, 2),
  ('fresh-juice', 'juice-mosambi', 'Mosambi Juice', 'Pure sweet lime juice bursting with fresh citrus.', 40, null, null, true, false, 0, 3),
  ('fresh-juice', 'juice-mango', 'Mango Juice', 'Smooth, sunny mango pulp juice served cool.', 40, null, null, true, false, 0, 4),
  ('fresh-juice', 'juice-anar', 'Anar (Pomegranate) Juice', 'Freshly extracted ruby pomegranate juice.', 50, null, null, true, false, 0, 5),
  ('fresh-juice', 'juice-banana', 'Banana Shake / Juice', 'Wholesome, naturally energizing chilled banana blend.', 50, null, null, true, false, 0, 6),

  -- Ice-Cream
  ('ice-cream', 'ice-vanilla', 'Vanilla Ice-Cream', 'Classic creamy vanilla scoop.', 50, null, null, true, false, 0, 1),
  ('ice-cream', 'ice-strawberry', 'Strawberry Ice-Cream', 'Light, fruity & smooth strawberry scoop.', 50, null, null, true, false, 0, 2),
  ('ice-cream', 'ice-pineapple', 'Pineapple Ice-Cream', 'Tropical tangy-sweet pineapple cream.', 50, null, null, true, false, 0, 3),
  ('ice-cream', 'ice-mango', 'Mango Ice-Cream', 'Rich, velvety ripe mango scoop.', 60, null, null, true, false, 0, 4),
  ('ice-cream', 'ice-butterscotch', 'Butterscotch Ice-Cream', 'Creamy caramel scoop loaded with golden praline crunch.', 60, null, null, true, false, 0, 5),
  ('ice-cream', 'ice-coffee-walnut', 'Coffee Walnut Ice-Cream', 'Aromatic roasted coffee cream studded with crunchy walnuts.', 70, null, 'Chef Pick', true, false, 0, 6),
  ('ice-cream', 'ice-chocolate', 'Chocolate Ice-Cream', 'Deep, decadent chocolate scoop.', 70, null, null, true, false, 0, 7),
  ('ice-cream', 'ice-blueberry', 'Blueberry Ice-Cream', 'Swirled berry cream with sweet-tart blueberry ripple.', 70, null, null, true, false, 0, 8),

  -- Cookies
  ('cookies', 'cookie-coconut', 'Coconut Cookies', 'Crisp, buttery bakery-baked golden coconut biscuits.', 70, null, null, true, false, 0, 1),
  ('cookies', 'cookie-choco-chips', 'Choco Chips Cookies', 'Crunchy cafe cookies studded generously with chocolate chips.', 90, null, 'Bestseller', true, false, 0, 2),
  ('cookies', 'cookie-ragi-jaggery', 'Ragi Jaggery Cookies', 'Wholesome millet cookies naturally sweetened with rich jaggery.', 110, null, 'Healthy Bake', true, false, 0, 3),

  -- Combos
  ('combos', 'combo-veg', 'Veg Feast Combo', '1 Large Veg Pizza + 2 Veg Burgers + 2 Chilled Cokes.', 499, 'assets/cafe-pizza.jpg', 'Save Big', true, false, 0, 1),
  ('combos', 'combo-nonveg', 'Non-Veg Feast Combo', '1 Large Chicken Pizza + 2 Chicken Burgers + 2 Chilled Cokes.', 749, 'assets/combo-nonveg.jpg', 'Crowd Favourite', false, false, 0, 2)
) as v(cat_slug, sku, name, description, price, image_url, badge, is_veg, allow_cheese, cheese_price, sort_order)
join cat on cat.slug = v.cat_slug
on conflict (sku) do update set
  category_id = excluded.category_id,
  name = excluded.name,
  description = excluded.description,
  price = excluded.price,
  image_url = excluded.image_url,
  badge = excluded.badge,
  is_vegetarian = excluded.is_vegetarian,
  allow_extra_cheese = excluded.allow_extra_cheese,
  extra_cheese_price = excluded.extra_cheese_price,
  sort_order = excluded.sort_order;

-- Product Variants (17: 5 pizzas x S/M/L + 1 pasta x White/Red Sauce)
with p as (select id, sku from public.products)
insert into public.product_variants (product_id, label, price, is_default, is_available, sort_order)
select p.id, v.label, v.price, v.is_default, true, v.sort_order
from (values
  ('pizza-margherita', 'S', 100, false, 1),
  ('pizza-margherita', 'M', 190, true,  2),
  ('pizza-margherita', 'L', 290, false, 3),

  ('pizza-paneer',     'S', 150, false, 1),
  ('pizza-paneer',     'M', 270, true,  2),
  ('pizza-paneer',     'L', 400, false, 3),

  ('pizza-mushroom',   'S', 150, false, 1),
  ('pizza-mushroom',   'M', 270, true,  2),
  ('pizza-mushroom',   'L', 400, false, 3),

  ('pizza-veg-spl',    'S', 200, false, 1),
  ('pizza-veg-spl',    'M', 370, true,  2),
  ('pizza-veg-spl',    'L', 540, false, 3),

  ('pizza-chicken',    'S', 200, false, 1),
  ('pizza-chicken',    'M', 390, true,  2),
  ('pizza-chicken',    'L', 590, false, 3),

  ('pasta-white-red',  'White Sauce', 100, true,  1),
  ('pasta-white-red',  'Red Sauce',   100, false, 2)
) as v(sku, label, price, is_default, sort_order)
join p on p.sku = v.sku
on conflict (product_id, label) do update set
  price = excluded.price,
  is_default = excluded.is_default,
  sort_order = excluded.sort_order;
