-- ============================================================================
-- Mahaveer Cake & Cafe Hub — Local Editorial Food Photography for All 59 Items
-- Maps cohesive, locally hosted images in assets/ to every menu product.
-- ============================================================================

update public.products
set image_url = case sku
  -- Pizza & Combos
  when 'pizza-margherita' then 'assets/cafe-pizza.jpg'
  when 'pizza-paneer' then 'assets/cafe-pizza.jpg'
  when 'pizza-mushroom' then 'assets/cafe-pizza.jpg'
  when 'pizza-veg-spl' then 'assets/cafe-pizza.jpg'
  when 'pizza-chicken' then 'assets/cafe-pizza.jpg'
  when 'combo-veg' then 'assets/cafe-pizza.jpg'
  when 'combo-nonveg' then 'assets/combo-nonveg.jpg'

  -- Burgers
  when 'burger-veg' then 'assets/combo-nonveg.jpg'
  when 'burger-paneer' then 'assets/combo-nonveg.jpg'
  when 'burger-mushroom' then 'assets/combo-nonveg.jpg'
  when 'burger-pizza' then 'assets/combo-nonveg.jpg'
  when 'burger-chicken' then 'assets/combo-nonveg.jpg'

  -- Sandwiches
  when 'sandwich-veg' then 'assets/menu-sandwich.jpg'
  when 'sandwich-paneer' then 'assets/menu-sandwich.jpg'
  when 'sandwich-chicken' then 'assets/menu-sandwich.jpg'

  -- Pasta & Bread
  when 'puff-paneer-mushroom' then 'assets/menu-puff.jpg'
  when 'puff-chicken' then 'assets/menu-puff.jpg'
  when 'hotdog-paneer' then 'assets/menu-hotdog.jpg'
  when 'hotdog-chicken' then 'assets/menu-hotdog.jpg'
  when 'wrap-paneer' then 'assets/menu-wrap.jpg'
  when 'wrap-chicken' then 'assets/menu-wrap.jpg'
  when 'bread-cheese-garlic' then 'assets/menu-garlic-bread.jpg'
  when 'bread-stuffed-garlic' then 'assets/menu-garlic-bread.jpg'
  when 'bread-toast' then 'assets/menu-garlic-bread.jpg'
  when 'bread-zingy-parcel' then 'assets/menu-garlic-bread.jpg'
  when 'pasta-white-red' then 'assets/menu-pasta.jpg'

  -- Desserts
  when 'dessert-chocolava' then 'assets/menu-choco-lava.jpg'
  when 'dessert-brownie' then 'assets/menu-brownie.jpg'
  when 'dessert-fruit-custard' then 'assets/menu-fruit-custard.jpg'

  -- Coffee
  when 'coffee-filter' then 'assets/cafe-coffee.jpg'
  when 'coffee-latte-hot' then 'assets/cafe-coffee.jpg'
  when 'coffee-cappuccino-hot' then 'assets/cafe-coffee.jpg'
  when 'coffee-cappuccino-cold' then 'assets/cafe-coffee.jpg'

  -- Mocktails & Shakes
  when 'drink-virgin-mocktail' then 'assets/menu-mocktail.jpg'
  when 'drink-blue-lagoon' then 'assets/menu-mocktail.jpg'
  when 'drink-green-apple' then 'assets/menu-mocktail.jpg'
  when 'drink-watermelon' then 'assets/menu-mocktail.jpg'
  when 'drink-oreo-shake' then 'assets/menu-shake.jpg'
  when 'drink-cold-coffee-shake' then 'assets/menu-shake.jpg'
  when 'drink-chocolate-shake' then 'assets/menu-shake.jpg'
  when 'drink-strawberry-shake' then 'assets/menu-shake.jpg'
  when 'drink-black-currant-shake' then 'assets/menu-shake.jpg'

  -- Fresh Juice
  when 'juice-apple' then 'assets/menu-juice.jpg'
  when 'juice-grape' then 'assets/menu-juice.jpg'
  when 'juice-mosambi' then 'assets/menu-juice.jpg'
  when 'juice-mango' then 'assets/menu-juice.jpg'
  when 'juice-anar' then 'assets/menu-juice.jpg'
  when 'juice-banana' then 'assets/menu-juice.jpg'

  -- Ice-Cream
  when 'ice-vanilla' then 'assets/menu-icecream.jpg'
  when 'ice-strawberry' then 'assets/menu-icecream.jpg'
  when 'ice-pineapple' then 'assets/menu-icecream.jpg'
  when 'ice-mango' then 'assets/menu-icecream.jpg'
  when 'ice-butterscotch' then 'assets/menu-icecream.jpg'
  when 'ice-coffee-walnut' then 'assets/menu-icecream.jpg'
  when 'ice-chocolate' then 'assets/menu-icecream.jpg'
  when 'ice-blueberry' then 'assets/menu-icecream.jpg'

  -- Cookies
  when 'cookie-coconut' then 'assets/menu-cookies.jpg'
  when 'cookie-choco-chips' then 'assets/menu-cookies.jpg'
  when 'cookie-ragi-jaggery' then 'assets/menu-cookies.jpg'

  else image_url
end;
