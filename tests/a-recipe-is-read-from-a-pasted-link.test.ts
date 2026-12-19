// "Import from a link" reads the schema.org Recipe a cooking page publishes as
// JSON-LD (lib/recipes/from-link.ts). Sites publish it in several shapes; each
// shape below is written for this test (no site's content is copied), and each
// is one a real page uses: a bare object, an array of objects, a WordPress-style
// `@graph`, a `@type` array, instructions as a string of HTML, as HowToSteps and
// as HowToSections, and durations and yields in their many spellings.
//
// And the page is untrusted: nothing that comes out may carry markup, and the
// only link that leaves is an http(s) photo.
import { describe, expect, it } from 'vitest';
import {
  canonicalRecipeUrl, extractRecipeFromHtml, instructionSteps, linkRecipeToNormalized, parseIngredientLine,
  parseIngredientText, parseIsoDurationMinutes, parseServings, pastedRecipe, plainText, sanitizeLinkRecipe,
} from '@/lib/recipes/from-link';

const PAGE = 'https://cooking.example.com/recipes/weeknight-soup';

/** A page carrying each block as JSON-LD, escaped the way publishers escape `<` inside a script. */
function page(...blocks: unknown[]): string {
  const scripts = blocks.map((b) => `<script type="application/ld+json">${JSON.stringify(b).replace(/</g, '\\u003c')}</script>`).join('\n');
  return `<!doctype html><html><head><title>Soup</title>${scripts}</head><body><h1>Soup</h1></body></html>`;
}

const SOUP = {
  '@context': 'https://schema.org',
  '@type': 'Recipe',
  name: 'Weeknight Tomato Soup',
  description: 'A quick soup for busy evenings.',
  image: 'https://cdn.example.com/soup.jpg',
  recipeYield: '4 servings',
  prepTime: 'PT10M',
  cookTime: 'PT25M',
  totalTime: 'PT35M',
  recipeCategory: 'Lunch',
  recipeCuisine: 'Italian',
  keywords: 'soup, tomato, quick',
  recipeIngredient: ['2 tbsp olive oil', '1 onion, diced', '1 (28 oz) can crushed tomatoes', '2 cups stock'],
  recipeInstructions: [
    { '@type': 'HowToStep', text: 'Soften the onion in the oil.' },
    { '@type': 'HowToStep', text: 'Add the tomatoes and stock and simmer.' },
  ],
};

describe('the shapes a recipe page publishes', () => {
  it('reads a single Recipe object', () => {
    const recipe = extractRecipeFromHtml(page(SOUP), PAGE)!;
    expect(recipe).toMatchObject({
      title: 'Weeknight Tomato Soup',
      description: 'A quick soup for busy evenings.',
      servings: 4, prepMins: 10, cookMins: 25, totalMins: 35,
      imageUrl: 'https://cdn.example.com/soup.jpg',
      sourceUrl: PAGE, category: 'lunch', cuisine: 'Italian', tags: ['soup', 'tomato', 'quick'],
    });
    expect(recipe.ingredients).toEqual([
      { quantity: '2', unit: 'tbsp', name: 'olive oil' },
      { quantity: '1', unit: '', name: 'onion, diced' },
      { quantity: '1', unit: '', name: '(28 oz) can crushed tomatoes' },
      { quantity: '2', unit: 'cups', name: 'stock' },
    ]);
    expect(recipe.steps).toEqual([
      { step: 1, text: 'Soften the onion in the oil.' },
      { step: 2, text: 'Add the tomatoes and stock and simmer.' },
    ]);
  });

  it('finds the Recipe inside an @graph next to the page, the site and the breadcrumbs', () => {
    const graph = {
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'WebSite', name: 'Example Cooking' },
        { '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', name: 'Soups' }] },
        { ...SOUP, '@type': ['Recipe', 'NewsArticle'], '@context': undefined },
      ],
    };
    expect(extractRecipeFromHtml(page(graph), PAGE)?.title).toBe('Weeknight Tomato Soup');
  });

  it('finds the Recipe in a top-level array, and in a later block than the first', () => {
    expect(extractRecipeFromHtml(page([{ '@type': 'Organization', name: 'Example' }, SOUP]), PAGE)?.title).toBe('Weeknight Tomato Soup');
    expect(extractRecipeFromHtml(page({ '@type': 'WebPage', name: 'x' }, SOUP), PAGE)?.title).toBe('Weeknight Tomato Soup');
  });

  it('finds a Recipe named as the mainEntity of a page, and a schema.org-prefixed type', () => {
    const wrapped = { '@type': 'WebPage', mainEntity: { ...SOUP, '@type': 'http://schema.org/Recipe' } };
    expect(extractRecipeFromHtml(page(wrapped), PAGE)?.title).toBe('Weeknight Tomato Soup');
  });

  it('keeps a section heading on the first step of its section', () => {
    expect(instructionSteps([
      { '@type': 'HowToSection', name: 'For the dough', itemListElement: [
        { '@type': 'HowToStep', text: 'Mix the flour and water.' },
        { '@type': 'HowToStep', text: 'Knead for five minutes.' },
      ] },
      { '@type': 'HowToSection', name: 'To finish', itemListElement: [{ '@type': 'HowToStep', name: 'Bake', text: 'Bake until golden.' }] },
    ])).toEqual([
      { step: 1, text: 'For the dough: Mix the flour and water.' },
      { step: 2, text: 'Knead for five minutes.' },
      { step: 3, text: 'To finish: Bake until golden.' },
    ]);
  });

  it('splits instructions written as one string of HTML, or of lines', () => {
    expect(instructionSteps('<ol><li>Chop.</li><li>Fry.</li><li>Serve.</li></ol>').map((s) => s.text)).toEqual(['Chop.', 'Fry.', 'Serve.']);
    expect(instructionSteps('1. Chop.\n2. Fry.\n\n3) Serve.').map((s) => s.text)).toEqual(['Chop.', 'Fry.', 'Serve.']);
    expect(instructionSteps(['Chop.', 'Fry.']).map((s) => s.text)).toEqual(['Chop.', 'Fry.']);
  });

  it('reads a step that holds its text in itemListElement directions', () => {
    expect(instructionSteps([{ '@type': 'HowToStep', itemListElement: [{ '@type': 'HowToDirection', text: 'Stir well.' }] }]))
      .toEqual([{ step: 1, text: 'Stir well.' }]);
  });

  it('takes the photo from a string, an array, or an ImageObject, resolved against the page', () => {
    const at = (image: unknown) => extractRecipeFromHtml(page({ ...SOUP, image }), PAGE)?.imageUrl;
    expect(at(['https://cdn.example.com/a.jpg', 'https://cdn.example.com/b.jpg'])).toBe('https://cdn.example.com/a.jpg');
    expect(at({ '@type': 'ImageObject', url: 'https://cdn.example.com/c.jpg', width: 800 })).toBe('https://cdn.example.com/c.jpg');
    expect(at([{ '@type': 'ImageObject', contentUrl: '/img/d.jpg' }])).toBe('https://cooking.example.com/img/d.jpg');
    expect(at('javascript:alert(1)')).toBeNull();
    expect(at('data:image/png;base64,AAAA')).toBeNull();
    expect(at('https://user:pw@cdn.example.com/e.jpg')).toBeNull();
  });

  it('uses a total time as the cook time when that is all the page gives', () => {
    const recipe = extractRecipeFromHtml(page({ ...SOUP, prepTime: undefined, cookTime: undefined, totalTime: 'PT1H' }), PAGE)!;
    expect(recipe).toMatchObject({ prepMins: null, cookMins: 60, totalMins: 60 });
  });

  it('accepts the older `ingredients` property', () => {
    const recipe = extractRecipeFromHtml(page({ ...SOUP, recipeIngredient: undefined, ingredients: ['3 eggs'] }), PAGE)!;
    expect(recipe.ingredients).toEqual([{ quantity: '3', unit: '', name: 'eggs' }]);
  });

  it('answers null for a page with no recipe, a recipe with nothing in it, or broken JSON', () => {
    expect(extractRecipeFromHtml('<html><body>Just a blog post</body></html>', PAGE)).toBeNull();
    expect(extractRecipeFromHtml(page({ '@type': 'Article', name: 'Ten soups' }), PAGE)).toBeNull();
    expect(extractRecipeFromHtml(page({ '@type': 'Recipe', name: 'Empty' }), PAGE)).toBeNull();
    expect(extractRecipeFromHtml('<script type="application/ld+json">{ "@type": "Recipe", </script>', PAGE)).toBeNull();
  });

  it('survives a raw newline inside a JSON string, which some sites emit', () => {
    const html = `<script type="application/ld+json">{"@type":"Recipe","name":"Line\nBreak Pie","recipeIngredient":["1 pie crust"]}</script>`;
    expect(extractRecipeFromHtml(html, PAGE)?.title).toBe('Line Break Pie');
  });
});

describe('the page is untrusted: only plain text comes out', () => {
  const hostile = {
    ...SOUP,
    name: '<img src=x onerror=alert(1)>Soup &amp; Bread',
    description: '&lt;script&gt;steal()&lt;/script&gt;Warm and <b>simple</b>',
    recipeIngredient: ['<a href="javascript:alert(1)">1 cup</a> rice', '\u202eevil\u202c 2 eggs'],
    recipeInstructions: [{ '@type': 'HowToStep', text: '<p onclick="x()">Boil &lt;b&gt;water&lt;/b&gt;.</p><script>alert(1)</script>' }],
    keywords: ['<i>tag</i>'],
  };
  const recipe = extractRecipeFromHtml(page(hostile), PAGE)!;
  const everyString = JSON.stringify(recipe);

  it('strips tags, including ones a site double-encoded, and decodes entities to text', () => {
    expect(recipe.title).toBe('Soup & Bread');
    expect(recipe.description).toBe('Warm and simple');
    expect(recipe.steps).toEqual([{ step: 1, text: 'Boil water.' }]);
    expect(recipe.tags).toEqual(['tag']);
    expect(recipe.ingredients[0]).toEqual({ quantity: '1', unit: 'cup', name: 'rice' });
  });

  it('leaves no angle-bracket markup, script, handler or bidi override anywhere', () => {
    expect(everyString).not.toMatch(/<[a-z/]/i);
    expect(everyString).not.toMatch(/onerror|onclick|javascript:|alert\(|steal\(/i);
    expect(everyString).not.toMatch(/[\u202a-\u202e\u2066-\u2069]/);
  });

  it('caps every field', () => {
    const long = extractRecipeFromHtml(page({ ...SOUP, name: 'a'.repeat(5_000), recipeIngredient: Array.from({ length: 500 }, (_, i) => `${i} g salt`) }), PAGE)!;
    expect(long.title.length).toBeLessThanOrEqual(200);
    expect(long.ingredients).toHaveLength(100);
    expect(plainText('x'.repeat(10_000), 50).length).toBeLessThanOrEqual(50);
  });
});

describe('durations, yields and ingredient lines', () => {
  it.each([
    ['PT1H30M', 90], ['P0DT0H20M', 20], ['PT45M0S', 45], ['PT0.5H', 30], ['P1D', 1440], ['PT90S', 2], [25, 25], ['15', 15],
  ] as const)('reads the duration %s as %i minutes', (value, minutes) => {
    expect(parseIsoDurationMinutes(value)).toBe(minutes);
  });

  it.each(['PT', 'P', '', 'about an hour', 'PT-5M', null, {}, 0])('refuses %j as a duration', (value) => {
    expect(parseIsoDurationMinutes(value)).toBeNull();
  });

  it('reads servings from a number, a phrase, a range or the first useful entry of an array', () => {
    expect(parseServings(6)).toBe(6);
    expect(parseServings('Serves 4-6')).toBe(4);
    expect(parseServings(['8', '8 servings'])).toBe(8);
    expect(parseServings(['', 'makes 12 muffins'])).toBe(12);
    expect(parseServings('a dozen')).toBeNull();
    expect(parseServings(0)).toBeNull();
    expect(parseServings(5_000)).toBeNull();
  });

  it.each([
    ['1 1/2 cups plain flour', { quantity: '1 1/2', unit: 'cups', name: 'plain flour' }],
    ['1/2 tsp. salt', { quantity: '1/2', unit: 'tsp', name: 'salt' }],
    ['½ cup milk', { quantity: '½', unit: 'cup', name: 'milk' }],
    ['2-3 cloves garlic', { quantity: '2-3', unit: 'cloves', name: 'garlic' }],
    ['250 g of butter', { quantity: '250', unit: 'g', name: 'butter' }],
    ['12oz pasta', { quantity: '12', unit: 'oz', name: 'pasta' }],
    ['2 large eggs', { quantity: '2', unit: '', name: 'large eggs' }],
    ['Salt and pepper to taste', { quantity: '', unit: '', name: 'Salt and pepper to taste' }],
    ['- 1 lemon', { quantity: '1', unit: '', name: 'lemon' }],
  ])('splits "%s"', (line, expected) => {
    expect(parseIngredientLine(line)).toEqual(expected);
  });

  it('reads pasted lines, skipping blanks', () => {
    expect(parseIngredientText('2 carrots\n\n  \n1 cup stock\r\nparsley')).toEqual([
      { quantity: '2', unit: '', name: 'carrots' },
      { quantity: '1', unit: 'cup', name: 'stock' },
      { quantity: '', unit: '', name: 'parsley' },
    ]);
  });
});

describe('the link a recipe is saved under', () => {
  it('is one canonical spelling: no fragment, no tracking, lower-case host', () => {
    expect(canonicalRecipeUrl('https://Cooking.Example.com/r/soup?utm_source=news&fbclid=1&id=7#comments'))
      .toBe('https://cooking.example.com/r/soup?id=7');
    expect(canonicalRecipeUrl('  cooking.example.com/r/soup ')).toBe('https://cooking.example.com/r/soup');
  });

  it.each(['javascript:alert(1)', 'file:///etc/passwd', 'ftp://example.com/x', 'https://u:p@example.com/', 'http://localhost/', 'https://exa mple.com/', '', 42])(
    'refuses %j', (value) => { expect(canonicalRecipeUrl(value)).toBeNull(); },
  );

  it('becomes the vault row\'s provider id, with an attribution naming the site', () => {
    const normalized = linkRecipeToNormalized(extractRecipeFromHtml(page(SOUP), `${PAGE}?utm_campaign=x`)!);
    expect(normalized).toMatchObject({
      sourceProvider: 'web', sourceRecipeId: PAGE, sourceUrl: PAGE, attribution: 'Saved from cooking.example.com',
    });
    // The page itself is never stored, only what was kept from it.
    expect(JSON.stringify(normalized.raw)).not.toContain('Soften');
  });
});

describe('a preview coming back from the browser is checked again', () => {
  const good = extractRecipeFromHtml(page(SOUP), PAGE)!;

  it('saves what was previewed unchanged', () => {
    expect(sanitizeLinkRecipe(good)).toEqual(good);
  });

  it('cleans markup and links a browser put back in', () => {
    const edited = sanitizeLinkRecipe({ ...good, title: '<b>Soup</b>', imageUrl: 'javascript:alert(1)', sourceUrl: `${PAGE}#x` })!;
    expect(edited).toMatchObject({ title: 'Soup', imageUrl: null, sourceUrl: PAGE });
  });

  it('refuses a shape it does not know, a bad link, or a recipe with nothing in it', () => {
    expect(sanitizeLinkRecipe({ ...good, extra: 1 })).toBeNull();
    expect(sanitizeLinkRecipe({ ...good, sourceUrl: 'javascript:alert(1)' })).toBeNull();
    expect(sanitizeLinkRecipe({ ...good, category: 'brunch-party' })).toBeNull();
    expect(sanitizeLinkRecipe({ ...good, ingredients: [], steps: [] })).toBeNull();
    expect(sanitizeLinkRecipe(null)).toBeNull();
    expect(sanitizeLinkRecipe('recipe')).toBeNull();
  });

  it('turns a pasted name and ingredient list into a recipe, and refuses one without either', () => {
    expect(pastedRecipe({ title: 'Grandma soup', ingredientsText: '2 carrots\n1 cup stock', sourceUrl: PAGE })).toMatchObject({
      title: 'Grandma soup', sourceUrl: PAGE, ingredients: [{ name: 'carrots' }, { name: 'stock' }], steps: [],
    });
    expect(pastedRecipe({ title: '', ingredientsText: '2 carrots', sourceUrl: PAGE })).toBeNull();
    expect(pastedRecipe({ title: 'Soup', ingredientsText: '  ', sourceUrl: PAGE })).toBeNull();
    expect(pastedRecipe({ title: 'Soup', ingredientsText: '2 carrots', sourceUrl: 'nope' })).toBeNull();
  });
});
