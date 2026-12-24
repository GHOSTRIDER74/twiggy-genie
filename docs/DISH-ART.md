# Dish artwork

The built-in imagegen tool produced the [dish sheet](../public/dishes.jpg). The web app uses a JPEG copy and maps the 46 dish names in [presentation.js](../public/presentation.js). The sixth cells of rows six and eight are unused. Pictures are illustrations only. The app uses the catalogue fields to display and check restrictions.

## Generation prompt

```text
Use case: product-mockup. Asset type: one sprite atlas for an Indian food app. Create a single landscape 4:3 contact sheet consisting of EXACTLY 48 delicious photorealistic food illustrations arranged in exactly 8 horizontal rows and 6 columns. 6 across x 8 down. All tiles rectangular landscape and equal-sized, perfectly aligned, NO gaps NO borders no outer padding. No writing, no labels, no logos, no humans. The image will be split at fixed 1/6 width and 1/8 height intervals. Each tile is a separate vivid food photo of an individual Indian dish centered on its own dish or bowl, tight closeup, warm daylight, beautiful authentic spices, rustic colorful backgrounds, consistent high three-quarter angle. Every tile edge to edge. No utensils crossing panels. Follow this precise sequence from left to right.
Row 1: Medu vada (brown savory ring fritters), white Idli with sambar, golden rolled Masala Dosa, rava upma, yellow lemon rice, red Mysore masala dosa.
Row 2: veg Manchurian balls, Kung Pao chicken, chilli paneer cubes, red Schezwan fried rice, egg fried rice, veg Hakka noodles.
Row 3: paneer biryani, egg biryani with halved boiled egg, veg dum biryani, mutton biryani, Hyderabadi chicken biryani with chicken leg, chicken Chettinad.
Row 4: pav bhaji, vada pav burger, pani puri hollow shells, dabeli, bhel puri, chicken kathi wrap cut in half.
Row 5: sprouts chaat, paneer tikka salad, yellow millet khichdi, grilled chicken bowl, quinoa salad, veg thali on round silver tray.
Row 6: rasmalai, fruit custard, peanut chikki brittle squares, gulab jamun, chocolate brownie, saffron dessert.
Row 7: jeera rice, chole bhature, black dal makhani, aloo paratha, rogan josh curry, butter chicken.
Row 8: paneer butter masala, kadai paneer with peppers, crispy fish fry, crab masala, prawn curry, curry and naan.
Check grid before rendering. Exactly six images in every row, eight rows, NO TEXT.
```
