/*
 * Menu Costing - recipes in an Excel file: a sheet for the Chef with the dishes that have no recipe yet
 * (each with suggested materials), and reading that sheet back to import it.
 *
 *   GESRecipeSheet.suggest(dishName)                       -> {lines: [{name, q, u}], note}   for 1000 people
 *   GESRecipeSheet.write(ExcelJS, dishes, materials)       -> workbook
 *   GESRecipeSheet.read(workbook, materials)               -> {recipes, newMaterials, problems}
 *     dishes: [{name, menus}], materials: [{name, unit, units}] (this app's materials)
 *     recipes: [{name, yield, lines: [{name, q, u}], row}], newMaterials: [{name, unit}], problems: [{row, text}]
 *
 * The suggestions are general kitchen quantities for a camp, not this company's: every one is marked
 * SUGGESTED in the file, and the Chef checks it before it is imported.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('../../../src/domain/menu'), require('../../../src/domain/menu-cost'));
  else root.GESRecipeSheet = factory(root.GVCMenu, root.GVCMenuCost);
})(typeof self !== 'undefined' ? self : this, function (Menu, Cost) {
  'use strict';

  var PEOPLE = 1000; // like the recipes that are here already
  var SHEET = 'Recipes', HEAD = ['Recipe (dish name)', 'For people', 'Material', 'Quantity', 'Unit', 'Note'];
  var SUGGESTED = 'SUGGESTED - check';

  // ------------------------------------------------------------------ suggestions (for 1000 people)
  function L(name, q, u) { return { name: name, q: q, u: u }; }
  var SPICE = function (n) { return L('Spices/Salt/Masala', n || PEOPLE, 'portion'); };
  var base = {
    curry: function (meat, kg) { return [L(meat, kg, 'kg'), L('Onion red', 40, 'kg'), L('Tomato', 25, 'kg'), L('TOMATO PASTE 800 GMS', 2.4, 'kg'), L('Oil', 15, 'ltr'), L('GARLIC DRY', 3, 'kg'), L('GINGER FRESH', 3, 'kg'), L('CORIANDER LEAVES', 2, 'kg'), SPICE()]; },
    stew: function (meat, kg) { return [L(meat, kg, 'kg'), L('Potato', 40, 'kg'), L('CARROT', 20, 'kg'), L('Onion red', 20, 'kg'), L('TOMATO PASTE 800 GMS', 3.2, 'kg'), L('Oil', 10, 'ltr'), L('GARLIC DRY', 4, 'kg'), SPICE()]; },
    grill: function (meat, kg) { return [L(meat, kg, 'kg'), L('Oil', 10, 'ltr'), L('GARLIC DRY', 4, 'kg'), L('Lemon', 5, 'kg'), SPICE()]; },
    fry: function (meat, kg) { return [L(meat, kg, 'kg'), L('Flour', 25, 'kg'), L('Egg', 200, 'pc'), L('Oil', 40, 'ltr'), SPICE()]; },
    sauce: function (meat, kg) { return [L(meat, kg, 'kg'), L('Mushroom', 20, 'kg'), L('Milk', 40, 'ltr'), L('Flour', 5, 'kg'), L('COOKING BUTTER', 5, 'kg'), L('Onion red', 15, 'kg'), L('Oil', 6, 'ltr'), SPICE()]; },
    rice: function (meat, kg) { return [L(meat, kg, 'kg'), L('Basmati rice', 100, 'kg'), L('Onion red', 30, 'kg'), L('Tomato', 15, 'kg'), L('Oil', 20, 'ltr'), L('GARLIC DRY', 3, 'kg'), SPICE()]; },
    vegDry: function (veg, kg) { return [L(veg, kg || 120, 'kg'), L('Onion red', 15, 'kg'), L('Oil', 10, 'ltr'), SPICE()]; },
    dal: function (dal) { return [L(dal || 'Dal', 40, 'kg'), L('Onion red', 10, 'kg'), L('Tomato', 10, 'kg'), L('Oil', 5, 'ltr'), L('GARLIC DRY', 1, 'kg'), SPICE()]; },
  };
  /** The meat of a dish name. */
  function meatOf(n) {
    if (/LIVER/.test(n)) return /BEEF/.test(n) ? ['Beef liver', 120] : ['Chicken liver', 120];
    if (/MUTTON|LAMB|GOSHT/.test(n)) return ['Mutton', 170];
    if (/KOFTA|KOUFTA|KEEMA|MINCE|MEAT ?BALL|KBAB|KEBAB/.test(n)) return ['Minced meat', 120];
    if (/BEEF|BISTEK|TAPA|PARES|NILAGA|OSSOBUCO|BOURGUIGNON|KALDARETA|AFRITADA|METCHADO|GUISADA|BINAGOONGAN/.test(n)) return ['BEEF CUBES FROZEN', 160];
    if (/CALAMAR/.test(n)) return ['Seafood mix', 120];
    if (/HAMMOUR|KING ?FISH|FISH|SARDIN|DAING/.test(n)) return ['Fish', 160];
    if (/SEA ?FOOD/.test(n)) return ['Seafood mix', 120];
    if (/CHICKEN|KFC|K\.F\.C|TANDOORI|SHAW|TAWOOK|TAOUK/.test(n)) return ['Chicken', 180];
    return null;
  }
  /** [test, lines] in order: the first that matches a part of the name is used. */
  var RULES = [
    [/\bTEA\b|COFFEE|ESPRESSO/, function () { return [L('Tea', 2, 'kg'), L('Coffee', 3, 'kg'), L('Sugar', 25, 'kg'), L('Milk', 100, 'ltr')]; }],
    [/BUTTER.*JAM|JAM.*HONEY|NUTELLA/, function () { return [L('COOKING BUTTER', 10, 'kg'), L('Mixed fruit jam', 15, 'kg'), L('Honey', 8, 'kg'), L('Chocolate spread', 8, 'kg')]; }],
    [/OATS/, function (n) { return [L('Oats', 40, 'kg'), L('Milk', 200, 'ltr'), L('Sugar', 15, 'kg')].concat(/BANANA|FRUIT/.test(n) ? [L('Fresh fruit', 40, 'kg')] : /HONEY/.test(n) ? [L('Honey', 10, 'kg')] : []); }],
    [/JUICE|DRY ?FRUIT/, function () { return [L('Juice (concentrate/powder)', PEOPLE, 'portion'), L('Milk', 100, 'ltr')]; }],
    [/CEREAL/, function () { return [L('Breakfast cereal', 30, 'kg'), L('Milk', 150, 'ltr')]; }],
    [/PANCAKE/, function () { return [L('Flour', 40, 'kg'), L('Egg', 600, 'pc'), L('Milk', 80, 'ltr'), L('Sugar', 10, 'kg'), L('Oil', 8, 'ltr')]; }],
    [/DANISH|CRUISAN|CROISSANT|CAKE|TART|STRUDEL|BOMPOLONI|PRIOSH|BRIOCHE|CRYP|CREPE/, function () { return [L('Assorted sweet (bought)', PEOPLE, 'portion')]; }],
    [/DES+ERT|SWEET$|PUDDING|CUSTARD|JELLY/, function () { return [L('Custard/Jelly mix', PEOPLE, 'portion')]; }],
    [/FRUIT/, function () { return [L('Fresh fruit', 200, 'kg')]; }],
    [/COLD CUT|SALAMI|SMOKED (BEEF|TURK)/, function () { return [L('Cold cuts (assorted)', 30, 'kg')]; }],
    [/CHEESE/, function () { return [L('Assorted cheese', 30, 'kg')]; }],
    [/RAITA|PACHADI/, function () { return [L('Yoghurt', 80, 'kg'), L('CUCUMBER SMALL', 20, 'kg'), L('Onion red', 5, 'kg'), SPICE()]; }],
    [/CURD RICE/, function () { return [L('Basmati rice', 40, 'kg'), L('Yoghurt', 80, 'kg'), SPICE()]; }],
    [/SALAD|GREEN CUTS/, function () { return [L('Salad vegetables', 100, 'kg'), L('Lemon', 3, 'kg'), L('Oil', 3, 'ltr'), SPICE()]; }],
    [/FOCACCIA|FUCASIA/, function () { return [L('Flour', 30, 'kg'), L('Oil', 5, 'ltr'), SPICE()]; }],
    [/MANAKISH|MANAKEESH/, function () { return [L('Flour', 50, 'kg'), L('Zaatar', 6, 'kg'), L('Cheese', 20, 'kg'), L('Oil', 10, 'ltr')]; }],
    [/PIZZA(?!YALO)/, function () { return [L('Flour', 60, 'kg'), L('MOZZARELLA CHEESE SHREDDED', 40, 'kg'), L('TOMATO PASTE 800 GMS', 4.8, 'kg'), L('Vegetables', 20, 'kg'), L('Oil', 5, 'ltr'), SPICE()]; }],
    [/BREAD(?!ED)|CHAPATI|CHAPPATI|PARATHA|PARATTHA/, function () { return [L('Wheat flour (atta)', 60, 'kg'), L('Oil', 4, 'ltr'), SPICE()]; }],
    [/DOSA/, function () { return [L('Rice batter', 50, 'kg'), L('Oil', 5, 'ltr')]; }],
    [/FRENCH TOAST/, function () { return [L('Sliced bread (loaf portion)', 100, 'loaf'), L('Egg', 800, 'pc'), L('Milk', 60, 'ltr'), L('Sugar', 10, 'kg'), L('Oil', 10, 'ltr')]; }],
    [/OMELET/, function () { return [L('Egg', 2000, 'pc'), L('Onion red', 10, 'kg'), L('Tomato', 10, 'kg'), L('Oil', 10, 'ltr'), SPICE()]; }],
    [/BOIL(ED)? EGG/, function () { return [L('Egg', 1000, 'pc'), SPICE()]; }],
    [/EGG ?(MASALA|CURR|CUEEY)/, function () { return [L('Egg', 1000, 'pc'), L('Onion red', 40, 'kg'), L('Tomato', 30, 'kg'), L('Oil', 12, 'ltr'), L('GARLIC DRY', 2, 'kg'), SPICE()]; }],
    [/BAKED BEANS/, function () { return [L('White beans', 40, 'kg'), L('TOMATO PASTE 800 GMS', 4, 'kg'), L('Sugar', 3, 'kg'), L('Oil', 3, 'ltr'), SPICE()]; }],
    [/FOUL/, function (n) { return [L('Fava beans (foul)', 40, 'kg'), L('Oil', 8, 'ltr'), L('Lemon', 4, 'kg'), L('GARLIC DRY', 2, 'kg'), L('Tomato', 10, 'kg'), SPICE()].concat(/ONION/.test(n) ? [L('Onion red', 10, 'kg')] : /PARSLEY/.test(n) ? [L('PARSLEY FRESH', 4, 'kg')] : /HUMMUS/.test(n) ? [L('White chana', 20, 'kg')] : []); }],
    [/FALAFEL/, function () { return [L('White chana', 40, 'kg'), L('Onion red', 10, 'kg'), L('PARSLEY FRESH', 5, 'kg'), L('GARLIC DRY', 3, 'kg'), L('Oil', 30, 'ltr'), SPICE()]; }],
    [/PAKKODA CURRY|PAKODA CURRY/, function () { return [L('Gram flour (pakoda)', 30, 'kg'), L('Onion red', 30, 'kg'), L('Yoghurt', 60, 'kg'), L('Oil', 30, 'ltr'), SPICE()]; }],
    [/PAKKODA|PAKODA/, function () { return [L('Gram flour (pakoda)', 40, 'kg'), L('Onion red', 40, 'kg'), L('Oil', 40, 'ltr'), SPICE()]; }],
    [/SAMBAR/, function () { return base.dal('Toor dal').concat([L('Vegetables', 30, 'kg'), L('Tamarind', 2, 'kg')]); }],
    [/RASAM/, function () { return [L('Dal + rasam', 20, 'kg'), L('Tamarind', 2, 'kg'), L('Tomato', 15, 'kg'), SPICE()]; }],
    [/MOONG|MONG|MUNGGO/, function (n) { return base.dal('Moong dal').concat(/PUMK|PUMPK/.test(n) ? [L('Red pumpkin', 40, 'kg')] : []); }],
    [/DAL|LENTIL/, function (n) { return base.dal('Dal').concat(/PUMK|PUMPK/.test(n) ? [L('Red pumpkin', 40, 'kg')] : [], /CHANNA|CHANA/.test(n) ? [L('Chana dal', 20, 'kg')] : []); }],
    [/SOUP|SHORBA/, function (n) { var m = meatOf(n); return [L('Vegetables', 40, 'kg'), L('Onion red', 8, 'kg'), L('Oil', 3, 'ltr'), L('Flour', 3, 'kg'), SPICE()].concat(m ? [L(m[0], 40, 'kg')] : [], /CREAM|MUSHROOM/.test(n) ? [L('Milk', 30, 'ltr')] : []); }],
    [/BIRYANI/, function (n) { var m = /VEG/.test(n) && !/CHICKEN|MUTTON/.test(n) ? ['Mixed veg', 80] : meatOf(n) || ['Chicken', 180]; return base.rice(m[0], m[1]).concat([L('Yoghurt', 20, 'kg'), L('CORIANDER LEAVES', 3, 'kg')]); }],
    [/MANSAF/, function () { return [L('Mutton', 200, 'kg'), L('jameed', 60, 'ltr'), L('Rice egyption', 80, 'kg'), L('Ghee', 5, 'kg'), L('ARABIC BREAD WHITE', 30, 'kg'), SPICE()]; }],
    [/MAQLUBA|MAKLUBA/, function (n) { var m = meatOf(n) || ['Chicken', 180]; return base.rice(m[0], m[1]).concat([L('Brinjal', 40, 'kg'), L('Cauliflower', 30, 'kg')]); }],
    [/KABSA|KHABSA|MANDI|PULAO|QIDRA|ZERB|TAPA EGG RICE|\bW RICE/, function (n) { var m = meatOf(n) || ['Chicken', 180]; return base.rice(m[0], m[1]).concat(/QIDRA/.test(n) ? [L('White chana', 15, 'kg')] : /ZERB/.test(n) ? [L('Yoghurt', 15, 'kg')] : /EGG/.test(n) ? [L('Egg', 1000, 'pc')] : []); }],
    [/FREEKEH/, function () { return [L('Chicken', 180, 'kg'), L('Freekeh', 70, 'kg'), L('Onion red', 15, 'kg'), L('Ghee', 5, 'kg'), L('Oil', 8, 'ltr'), SPICE()]; }],
    [/MUL?O(KH|K)IYA|MOLOKHIYA/, function () { return [L('Chicken', 160, 'kg'), L('Molokhia (frozen)', 60, 'kg'), L('GARLIC DRY', 6, 'kg'), L('CORIANDER LEAVES', 3, 'kg'), L('Oil', 8, 'ltr'), SPICE()]; }],
    [/KIBBEH/, function () { return [L('Minced meat', 80, 'kg'), L('Burghul', 50, 'kg'), L('Yoghurt', 150, 'kg'), L('Onion red', 15, 'kg'), L('Oil', 15, 'ltr'), L('GARLIC DRY', 3, 'kg'), SPICE()]; }],
    [/MAHASHI|MAHSHI/, function () { return [L('Vegetables', 100, 'kg'), L('Rice egyption', 30, 'kg'), L('Minced meat', 40, 'kg'), L('Tomato', 30, 'kg'), L('TOMATO PASTE 800 GMS', 3.2, 'kg'), L('Oil', 6, 'ltr'), SPICE()]; }],
    [/MUSAKAN/, function () { return [L('Chicken', 150, 'kg'), L('Onion red', 60, 'kg'), L('ARABIC BREAD WHITE', 40, 'kg'), L('Oil', 15, 'ltr'), SPICE()]; }],
    [/MUS+AKA|MOUSSAKA/, function (n) { return [L('Brinjal', 120, 'kg'), L('Tomato', 30, 'kg'), L('TOMATO PASTE 800 GMS', 2.4, 'kg'), L('Oil', 30, 'ltr'), L('Onion red', 15, 'kg'), SPICE()].concat(/BEEF|MEAT/.test(n) ? [L('Minced meat', 60, 'kg')] : []); }],
    [/SHAW/, function () { return [L('Chicken', 180, 'kg'), L('ARABIC BREAD WHITE', 50, 'kg'), L('GARLIC DRY', 5, 'kg'), L('Yoghurt', 10, 'kg'), L('Salad vegetables', 20, 'kg'), L('Oil', 10, 'ltr'), SPICE()]; }],
    [/SAJ(EH|IAH)/, function () { return [L('BEEF CUBES FROZEN', 150, 'kg'), L('Onion red', 30, 'kg'), L('Vegetables', 30, 'kg'), L('ARABIC BREAD WHITE', 40, 'kg'), L('Oil', 10, 'ltr'), SPICE()]; }],
    [/BURGER/, function () { return [L('Minced meat', 120, 'kg'), L('Burger bun', 1000, 'pc'), L('Salad vegetables', 20, 'kg'), L('Cheese', 15, 'kg'), SPICE()]; }],
    [/SANDW|SANDWETSH/, function () { return [L('Chicken', 100, 'kg'), L('Bread roll', 1000, 'pc'), L('Salad vegetables', 20, 'kg'), L('Cheese', 10, 'kg'), SPICE()]; }],
    [/QUESADILLA|BURRITO|ENCHILADA|MEXICAN/, function () { return [L('Chicken', 150, 'kg'), L('Tortilla', 1000, 'pc'), L('Cheese', 25, 'kg'), L('Capsicum', 20, 'kg'), L('Onion red', 15, 'kg'), L('Rajma (kidney beans)', 10, 'kg'), L('Oil', 8, 'ltr'), SPICE()]; }],
    [/LASAGNA/, function () { return [L('Pasta', 60, 'kg'), L('Minced meat', 80, 'kg'), L('Tomato', 30, 'kg'), L('MOZZARELLA CHEESE SHREDDED', 30, 'kg'), L('Milk', 40, 'ltr'), L('Flour', 5, 'kg'), L('COOKING BUTTER', 5, 'kg'), SPICE()]; }],
    [/UDON|RAMEN/, function () { return [L('Noodles', 70, 'kg'), L('BEEF CUBES FROZEN', 80, 'kg'), L('Egg', 1000, 'pc'), L('Vegetables', 30, 'kg'), L('Soy sauce', 10, 'ltr'), SPICE()]; }],
    [/NOODLE/, function () { return [L('Noodles', 80, 'kg'), L('Mixed veg', 40, 'kg'), L('Oil', 10, 'ltr'), L('Soy sauce', 8, 'ltr'), SPICE()]; }],
    [/RISOTTO/, function () { return [L('Rice egyption', 80, 'kg'), L('Mushroom', 20, 'kg'), L('Onion red', 10, 'kg'), L('COOKING BUTTER', 6, 'kg'), L('PARMESAN CHEESE', 5, 'kg'), L('Oil', 4, 'ltr'), SPICE()]; }],
    [/PASTA|PENNE|SPAGHETTI|MACARONI|RAVIOLI|FUSILLI|TORTELLINI/, function () { return [L('Pasta', 90, 'kg'), L('Tomato', 30, 'kg'), L('TOMATO PASTE 800 GMS', 4, 'kg'), L('Oil', 8, 'ltr'), L('Cheese', 10, 'kg'), L('GARLIC DRY', 2, 'kg'), SPICE()]; }],
    [/SPRING ROLL/, function () { return [L('Spring roll (frozen)', 2000, 'pc'), L('Oil', 20, 'ltr')]; }],
    [/SOUSAGE|SAUSAGE/, function (n) { return [L('BEEF SAUSAGE', 0, 'pkt'), L('Oil', 6, 'ltr')].concat(/ONION|CAPSICUM|MASALA/.test(n) ? [L('Onion red', 30, 'kg'), L('Capsicum', 20, 'kg'), SPICE()] : [], /RICE/.test(n) ? [L('Basmati rice', 100, 'kg')] : []); }],
    [/ADOBO/, function () { return base.stew('Chicken', 180).concat([L('Soy sauce', 15, 'ltr'), L('Vinegar', 10, 'ltr')]); }],
    [/TINOLA|SINIGANG|SOPAS|NILAGA/, function (n) { var m = meatOf(n) || ['Chicken', 160]; return [L(m[0], m[1], 'kg'), L('Vegetables', 60, 'kg'), L('Onion red', 15, 'kg'), L('GINGER FRESH', 4, 'kg'), L('Oil', 5, 'ltr'), SPICE()].concat(/SOPAS/.test(n) ? [L('Macaroni', 30, 'kg'), L('Milk', 40, 'ltr')] : []); }],
    [/STROGANOFF|MASHROOM|MUSHROOM|CREAM|ALA ?CREAM|ALFREDO/, function (n) { var m = meatOf(n); return m ? base.sauce(m[0], m[1]) : [L(/POTATO/.test(n) ? 'Potato' : 'Mushroom', /POTATO/.test(n) ? 150 : 100, 'kg'), L('Milk', 40, 'ltr'), L('COOKING BUTTER', 6, 'kg'), L('Flour', 4, 'kg'), SPICE()]; }],
    [/STEW|BOURGUIGNON|OSSOBUCO|KALDARETA|AFRITADA|METCHADO|GUISADA|BINAGOONGAN|PARES|BISTEK|IDAM|SHEP|TAGIN|DAWD|ROSTER|ROAST|POSADA|MASSAIA|RATATOUILLE|BOILED/, function (n) { var m = meatOf(n) || ['Chicken', 180]; return base.stew(m[0], m[1]).concat(/OKRA/.test(n) ? [L('Okra (bhindi)', 60, 'kg')] : [], /PEAS/.test(n) ? [L('Green peas', 20, 'kg')] : [], /SHEP/.test(n) ? [L('Potato', 80, 'kg')] : []); }],
    [/GRILL|GIRL|GIRELL|BBQ|TANDOORI|TAWOOK|TAOUK|SHISH|OVEN|LEMON|ROSEMARY|CHIMICHURRI|PROVENCAL|HONEY|HUNNY|MUSTARD|SAYADIEH|PIZZAYALO|SARSYADO|ROLLAT|ROLLER|GINATAAN|SWEET AND SOUR|TAPA|TOSINO|CORDBEEF|DAING/, function (n) {
      var m = meatOf(n);
      if (!m && /VEG|POTATO/.test(n)) return null; // vegetables or potatoes: the rules below
      m = m || ['Chicken', 200];
      return base.grill(m[0], m[1] + 20).concat(/RICE/.test(n) ? [L('Basmati rice', 100, 'kg')] : [], /SAYADIEH/.test(n) ? [L('Basmati rice', 90, 'kg'), L('Onion red', 30, 'kg')] : [], /SWEET AND SOUR/.test(n) ? [L('Capsicum', 20, 'kg'), L('Sugar', 6, 'kg'), L('Vinegar', 5, 'ltr')] : [], /GINATAAN/.test(n) ? [L('COCONUT POWDER', 10, 'kg')] : [], /OKRA/.test(n) ? [L('Okra (bhindi)', 60, 'kg')] : [], /TANDOORI/.test(n) ? [L('Yoghurt', 30, 'kg')] : []);
    }],
    [/^F\.F$|KFC|K\.F\.C|FRY|FRIES|FRIED|FINGER|BREADED|TEMPURA|PASTELLA|CALAMAR|FISH BALL|CHIPS/, function (n) {
      if (/^F\.F$|^FRIES$/.test(n)) return [L('Potato', 150, 'kg'), L('Oil', 30, 'ltr'), SPICE()];
      if (/EGGPLANT|BRINJAL/.test(n)) return [L('Brinjal', 120, 'kg'), L('Oil', 30, 'ltr'), SPICE()];
      var m = meatOf(n) || ['Chicken', 200];
      return base.fry(m[0], m[1]).concat(/CHIPS/.test(n) ? [L('Potato', 120, 'kg')] : [], /RICE/.test(n) ? [L('Basmati rice', 100, 'kg')] : [], /SEMOLINA/.test(n) ? [L('Semolina (rava)', 15, 'kg')] : []);
    }],
    [/KOFTA|KOUFTA|MEAT ?BALL|KBAB|KEBAB|KEEMA/, function (n) { return [L('Minced meat', 120, 'kg'), L('Onion red', 20, 'kg'), L('Tomato', 30, 'kg'), L('TOMATO PASTE 800 GMS', 3.2, 'kg'), L('Oil', 10, 'ltr'), L('PARSLEY FRESH', 3, 'kg'), SPICE()].concat(/POTATO/.test(n) ? [L('Potato', 60, 'kg')] : [], /TAHINA/.test(n) ? [L('Tahina', 10, 'kg')] : [], /PEAS/.test(n) ? [L('Green peas', 30, 'kg')] : []); }],
    [/LIVER/, function (n) { var m = meatOf(n); return [L(m[0], m[1], 'kg'), L('Onion red', 30, 'kg'), L('Capsicum', 20, 'kg'), L('Oil', 10, 'ltr'), L('GARLIC DRY', 3, 'kg'), SPICE()]; }],
    [/PAN+E+R/, function (n) { return [L('Paneer', 80, 'kg'), L('Onion red', 30, 'kg'), L('Tomato', 30, 'kg'), L('Oil', 10, 'ltr'), SPICE()].concat(/BURJI|BHURJI/.test(n) ? [L('Capsicum', 15, 'kg')] : [L('Green peas', 20, 'kg')]); }],
    [/CHICKEN|MUTTON|BEEF|FISH|SARDIN|SEA ?FOOD|GOSHT|SALONA|MASALA|CURRY|CURRE|KORMA|KHURRUMA|MAKH|HANDI|TIKA|TIKKA|SAWANE|PEPAR|OKRA/, function (n) {
      var m = meatOf(n) || (/KORMA|KHURRUMA|MAKH|HANDI|TIKA|TIKKA|SAWANE/.test(n) ? ['Chicken', 180] : null);
      if (!m) return null;
      var lines = base.curry(m[0], m[1]);
      if (/KORMA|KHURRUMA|MAKH|BUTTER/.test(n)) lines.push(L('Yoghurt', 15, 'kg'), L('Milk', 20, 'ltr'));
      if (/POTATO|ALOO/.test(n)) lines.push(L('Potato', 60, 'kg'));
      if (/OKRA/.test(n)) lines.push(L('Okra (bhindi)', 60, 'kg'));
      return lines;
    }],
    [/MASHED POTATO/, function () { return [L('Potato', 150, 'kg'), L('Milk', 30, 'ltr'), L('COOKING BUTTER', 8, 'kg'), SPICE()]; }],
    [/POTATO|ALOO|WEDG|CRAQU|LAYONAIS|BOLANJER/, function (n) { return [L('Potato', /MARROW|MARRO|CABBAG/.test(n) ? 60 : 150, 'kg'), L('Oil', /WEDG|CRAQU/.test(n) ? 20 : 10, 'ltr'), SPICE()].concat(/PARSL/.test(n) ? [L('PARSLEY FRESH', 3, 'kg')] : [], /LAYONAIS/.test(n) ? [L('Onion red', 30, 'kg')] : [], /BOLANJER/.test(n) ? [L('Onion red', 20, 'kg'), L('Milk', 20, 'ltr')] : [], /MARROW|MARRO/.test(n) ? [L('marrow', 60, 'kg')] : [], /CABBAGE|CABBAG/.test(n) ? [L('Cabbage WHITE', 70, 'kg')] : []); }],
    [/VERMICELLI RICE/, function () { return [L('Rice egyption', 90, 'kg'), L('VERMICELLI 400 GMS', 10, 'kg'), L('Oil', 6, 'ltr'), SPICE()]; }],
    [/RICE/, function () { return [L('Basmati rice', 100, 'kg'), L('Oil', 3, 'ltr'), SPICE()]; }],
    [/AVIAL|AVAIL/, function () { return [L('Vegetables', 120, 'kg'), L('Coconut', 20, 'kg'), L('Yoghurt', 15, 'kg'), L('COCONUT OIL 1 LTR', 4, 'ltr'), L('CURRY LEAVES', 1, 'kg'), SPICE()]; }],
    [/BEETROOT/, function () { return base.vegDry('Beetroot', 110); }],
    [/BHINDI|OKRA/, function () { return base.vegDry('Okra (bhindi)', 120); }],
    [/GOBI|CAWLFLOVER|CAULI/, function (n) { return base.vegDry('Cauliflower', /PEAS/.test(n) ? 80 : 120).concat(/PEAS/.test(n) ? [L('Green peas', 40, 'kg')] : []); }],
    [/CABBAG/, function (n) { return base.vegDry('Cabbage WHITE', /PEAS/.test(n) ? 90 : 120).concat(/PEAS/.test(n) ? [L('Green peas', 30, 'kg')] : []); }],
    [/PALAK|SPINACH/, function () { return base.vegDry('Spinach', 120).concat([L('GARLIC DRY', 4, 'kg')]); }],
    [/GREENBEA|GREEN BEAN|CUT ?BEAN/, function () { return base.vegDry('Cut beans', 120); }],
    [/WHITE BEANS/, function () { return [L('White beans', 40, 'kg'), L('Tomato', 25, 'kg'), L('Onion red', 15, 'kg'), L('Oil', 8, 'ltr'), SPICE()]; }],
    [/YAM/, function () { return base.vegDry('Yam', 120); }],
    [/CARROT/, function (n) { return base.vegDry('CARROT', 60).concat(/MARROW/.test(n) ? [L('marrow', 60, 'kg')] : []); }],
    [/MARROW|MARRO/, function () { return base.vegDry('marrow', 120); }],
    [/BROCCOLI/, function () { return [L('Broccoli', 100, 'kg'), L('COOKING BUTTER', 3, 'kg'), SPICE()]; }],
    [/EGGPLANT|MELANZANE|BRINJAL/, function (n) { return [L('Brinjal', 120, 'kg'), L('Tomato', 25, 'kg'), L('Oil', 20, 'ltr'), SPICE()].concat(/PARMESAN/.test(n) ? [L('PARMESAN CHEESE', 8, 'kg'), L('MOZZARELLA CHEESE SHREDDED', 15, 'kg')] : []); }],
    [/ZUCCHIN|KHUSA|KUSA|KOUSA/,function () { return [L('Zucchini', 120, 'kg'), L('Oil', 8, 'ltr'), L('GARLIC DRY', 2, 'kg'), SPICE()]; }],
    [/PEPERONATA|CAPSICUM/, function () { return [L('Capsicum', 100, 'kg'), L('Onion red', 20, 'kg'), L('Tomato', 20, 'kg'), L('Oil', 8, 'ltr'), SPICE()]; }],
    [/IDLI|IDLY/, function () { return [L('Rice batter', 60, 'kg'), L('Oil', 2, 'ltr')]; }],
    [/POHA/, function () { return [L('Poha (flattened rice)', 40, 'kg'), L('Onion red', 10, 'kg'), L('Green peas', 5, 'kg'), L('Oil', 5, 'ltr'), L('CURRY LEAVES', 0.5, 'kg'), SPICE()]; }],
    [/UPMA|UPPUMA/, function () { return [L('Semolina (rava)', 40, 'kg'), L('Onion red', 10, 'kg'), L('Vegetables', 10, 'kg'), L('Oil', 6, 'ltr'), L('CURRY LEAVES', 0.5, 'kg'), SPICE()]; }],
    [/GRATIN/, function (n) { return [L(/POTATO/.test(n) ? 'Potato' : 'Mixed veg', /POTATO/.test(n) ? 130 : 100, 'kg'), L('Milk', 30, 'ltr'), L('Cheese', 15, 'kg'), L('COOKING BUTTER', 5, 'kg'), L('Flour', 4, 'kg'), SPICE()]; }],
    [/TORLE|TURLI|MIX ?VEG|VEGETABLE|GRILL/, function () { return [L('Mixed veg', 130, 'kg'), L('Tomato', 15, 'kg'), L('Oil', 10, 'ltr'), SPICE()]; }],
  ];

  function ruleOf(part) { for (var i = 0; i < RULES.length; i++) if (RULES[i][0].test(part)) { var lines = RULES[i][1](part); if (lines) return { i: i, lines: lines }; } return null; }

  /**
   * Suggested materials of a dish for 1000 people. A name with two dishes ("FISH FRY / RASAM") gets both;
   * two of the same kind ("CHICKEN BIRYANI / VEG BIRYANI") are alternatives: half each.
   */
  function suggest(name) {
    var n = Menu.cleanName(name).replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim();
    var whole = ruleOf(n);
    var parts = n.split(/\s*\/\s*/).filter(Boolean);
    var found = parts.length > 1 ? parts.map(ruleOf) : [whole];
    if (found.some(function (f) { return !f; }) || /TEA|COFFEE|BUTTER.*JAM|JUICE|DRY ?FRUIT|DANISH|CRUISAN/.test(n)) found = [whole];
    if (!found[0]) return { lines: [], note: 'No suggestion: write the materials' };
    var alike = found.length > 1 && found.every(function (f) { return f.i === found[0].i; });
    var share = alike ? 1 / found.length : 1, sum = {}, order = [];
    found.forEach(function (f) {
      f.lines.forEach(function (l) {
        var k = l.name + '|' + l.u;
        if (!sum[k]) { sum[k] = { name: l.name, q: 0, u: l.u }; order.push(k); }
        sum[k].q += l.q * (l.u === 'portion' ? (alike ? share : 1 / found.length) : share);
      });
    });
    var lines = order.map(function (k) { var l = sum[k]; return { name: l.name, q: Math.round(l.q * 100) / 100, u: l.u }; });
    return { lines: lines, note: found.length > 1 ? (alike ? 'Two kinds, half each' : 'Two dishes together') : '' };
  }

  // ------------------------------------------------------------------ the materials of this app
  var same = function (s) { return Cost.tidy(s).toUpperCase(); };
  function index(materials) { var out = {}; (materials || []).forEach(function (m) { out[same(m.name)] = m; }); return out; }
  function hasUnit(m, unit) { return !!Cost.unitSize({ unit: m.unit, units: (m.units || []).map(function (u) { return typeof u === 'string' ? { name: u, size: 1 } : u; }) }, unit); }

  /** A suggested line as it goes in the file: in the unit of the material that is here. */
  function lineFor(l, known) {
    var m = known[same(l.name)];
    if (!m) return { name: l.name, q: l.q || '', u: l.u, note: 'New material (not in the list yet)' };
    if (l.q && hasUnit(m, l.u)) return { name: m.name, q: l.q, u: l.u, note: '' };
    return { name: m.name, q: '', u: m.unit, note: 'Write the quantity in ' + m.unit };
  }

  // ------------------------------------------------------------------ writing
  var BROWN = 'FF7C2D12', PALE = 'FFFBEFE3', AMBER = 'FFFEF3C7', LINE = 'FFD6DCE3';
  function box(cell) { var s = { style: 'thin', color: { argb: LINE } }; cell.border = { top: s, left: s, bottom: s, right: s }; }

  function write(ExcelJS, dishes, materials) {
    var book = new ExcelJS.Workbook(), known = index(materials);
    book.creator = 'GES Operations Portal';
    var how = book.addWorksheet('How to use');
    how.getColumn(1).width = 110;
    [
      'RECIPES FOR THE DISHES THAT HAVE NO RECIPE YET',
      '',
      '1. Every dish of the menu without a recipe is on the sheet "Recipes", with SUGGESTED materials for ' + PEOPLE + ' people.',
      '   The suggestions are general kitchen quantities, not ours: the Executive Chef checks and corrects every one.',
      '2. One line for each material. The first line of a recipe has its name and "For people"; the next lines leave them empty.',
      '3. Change the quantity, delete a line, or add a line (insert a row under the recipe). Use the names of the sheet "Materials".',
      '   A material that is not in that list is added as a new material: write its unit (kg, ltr, pc, portion ...).',
      '4. To leave a dish out, delete all its lines. A line with no quantity is not imported, and the page says so.',
      '5. Delete the word in the column "Note" when a recipe is checked (it is not imported, it only helps).',
      '6. An Admin imports the file in Menu Costing > Import > Recipes from Excel. A recipe with the same name as one',
      '   that is already here is never changed.',
    ].forEach(function (t, i) { var c = how.getCell(i + 1, 1); c.value = t; c.font = { name: 'Arial', size: i ? 10 : 13, bold: !i, color: { argb: i ? 'FF1A2030' : BROWN } }; });

    var sheet = book.addWorksheet(SHEET, { views: [{ state: 'frozen', ySplit: 1 }] });
    [40, 11, 34, 11, 10, 34].forEach(function (w, i) { sheet.getColumn(i + 1).width = w; });
    var head = sheet.getRow(1);
    HEAD.forEach(function (t, i) { var c = head.getCell(i + 1); c.value = t; c.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BROWN } }; box(c); });
    var r = 2;
    dishes.forEach(function (d) {
      var s = suggest(d.name), lines = s.lines.map(function (l) { return lineFor(l, known); });
      if (!lines.length) lines = [{ name: '', q: '', u: '', note: s.note }];
      lines.forEach(function (l, i) {
        var row = sheet.getRow(r++);
        row.values = [i ? null : d.name, i ? null : PEOPLE, l.name || null, l.q === '' ? null : l.q, l.u || null, i ? (l.note || null) : [SUGGESTED, s.note, l.note].filter(Boolean).join('. ')];
        for (var c = 1; c <= 6; c++) { var cell = row.getCell(c); cell.font = { name: 'Arial', size: 10, bold: c === 1 }; box(cell); if (!i) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: PALE } }; }
        if (l.note || !i) row.getCell(6).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: AMBER } };
      });
    });

    var list = book.addWorksheet('Materials', { views: [{ state: 'frozen', ySplit: 1 }] });
    [40, 10, 24].forEach(function (w, i) { list.getColumn(i + 1).width = w; });
    list.getRow(1).values = ['Material', 'Unit', 'Other units'];
    list.getRow(1).font = { name: 'Arial', size: 10, bold: true };
    (materials || []).slice().sort(function (a, b) { return same(a.name) < same(b.name) ? -1 : 1; }).forEach(function (m, i) {
      list.getRow(i + 2).values = [m.name, m.unit, (m.units || []).map(function (u) { return typeof u === 'string' ? u : u.name; }).join(', ')];
    });
    return book;
  }

  // ------------------------------------------------------------------ reading
  function text(cell) {
    var v = cell.value;
    if (v && typeof v === 'object') v = 'result' in v ? v.result : Array.isArray(v.richText) ? v.richText.map(function (t) { return t.text; }).join('') : v.text;
    return v === null || v === undefined ? '' : String(v).trim();
  }
  /**
   * The recipes of a file made by write() and filled in by the Chef. Nothing is guessed: a line that
   * cannot be read is a problem, said with its row.
   */
  function read(workbook, materials) {
    var sheet = workbook.getWorksheet(SHEET), known = index(materials), out = { recipes: [], newMaterials: [], problems: [] };
    if (!sheet || text(sheet.getCell(1, 1)) !== HEAD[0]) { out.problems.push({ row: 0, text: 'This file has no sheet "' + SHEET + '" made by this page. Download the template first.' }); return out; }
    var current = null, added = {};
    var say = function (row, t) { out.problems.push({ row: row, text: t }); };
    for (var r = 2; r <= sheet.rowCount; r++) {
      var row = sheet.getRow(r), name = text(row.getCell(1)), people = text(row.getCell(2)), mat = Cost.tidy(text(row.getCell(3))), qText = text(row.getCell(4)), unit = text(row.getCell(5));
      if (name) {
        current = { name: Menu.cleanName(name), yield: Number(people), lines: [], row: r };
        out.recipes.push(current);
        var nameBad = Menu.nameProblem(current.name);
        if (nameBad) { current.bad = true; say(r, current.name + ': ' + nameBad); }
        if (!Number.isInteger(current.yield) || current.yield < 1 || current.yield > 100000) { current.bad = true; say(r, current.name + ': "For people" must be a whole number, so the recipe is left out.'); }
      }
      if (!mat && !qText) continue;
      if (!current) { say(r, 'A material without a recipe name above it.'); continue; }
      var q = Number(qText);
      if (!mat) { say(r, current.name + ': a quantity without a material.'); continue; }
      if (!qText) { say(r, current.name + ': ' + mat + ' has no quantity, so it is left out.'); continue; }
      if (!(q > 0) || q > 1000000) { say(r, current.name + ': the quantity of ' + mat + ' is not a number above 0 (up to 1,000,000).'); continue; }
      if (mat.length > 90) { say(r, current.name + ': the name of a material is too long.'); continue; }
      var m = known[same(mat)] || added[same(mat)], u = Cost.unitName(unit);
      if (!m) {
        if (!u) { say(r, current.name + ': ' + mat + ' is a new material, so write its unit.'); continue; }
        m = added[same(mat)] = { name: mat, unit: u, units: [] };
      }
      if (!u) u = m.unit;
      if (!hasUnit(m, u)) { say(r, current.name + ': ' + m.name + ' is counted in ' + m.unit + ', not in "' + unit + '".'); continue; }
      current.lines.push({ name: m.name, q: q, u: u });
    }
    var names = {};
    out.recipes = out.recipes.filter(function (x) {
      if (x.bad) return false;
      if (!x.lines.length) { say(x.row, x.name + ': no materials, so it is left out.'); return false; }
      if (x.lines.length > Cost.MAX_LINES) { say(x.row, x.name + ': a recipe can have at most ' + Cost.MAX_LINES + ' materials, so it is left out.'); return false; }
      var key = Menu.bareName(x.name);
      if (names[key]) { say(x.row, x.name + ': this recipe is in the file twice; only the first one is imported.'); return false; }
      return (names[key] = true);
    }).map(function (x) { return { name: x.name, yield: x.yield, lines: x.lines, row: x.row }; });
    // new materials: only those that an imported recipe uses
    var used = {};
    out.recipes.forEach(function (x) { x.lines.forEach(function (l) { var a = added[same(l.name)]; if (a && !used[same(a.name)]) { used[same(a.name)] = true; out.newMaterials.push({ name: a.name, unit: a.unit }); } }); });
    out.problems.sort(function (a, b) { return a.row - b.row; });
    return out;
  }

  return { suggest: suggest, write: write, read: read, PEOPLE: PEOPLE, SHEET: SHEET };
});
