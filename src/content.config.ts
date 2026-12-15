import { defineCollection, z } from 'astro:content';
import { glob } from 'astro/loaders';

// Book landing pages: a testimonial picked by id (`excerpt` replaces a long body,
// with an ellipsis wherever text is cut), and a door's copy
const landingReview = z.object({ id: z.string(), excerpt: z.string().optional() });
const landingDoor = z.object({
  title: z.string().optional(),
  line: z.string().optional(),
  review: landingReview.optional(),
});

// A product's edition in another language (Press suite_006 §2): the market's ASINs and
// the edition's own words, as Amazon shows them. A /<lang>/ landing page is built only for
// a product with an edition in that language. `kuEnrolled` decides the KU button.
// A book's edition can be just its title, ASIN and cover (what the box-set page and the
// doors show); its own landing page is built only once it has a blurb too.
const editionReview = z.object({ title: z.string().optional(), body: z.string(), reviewer: z.string() });
const editionDoor = z.object({ title: z.string().optional(), line: z.string().optional() });
const edition = z.object({
  asin: z.string(),
  paperbackAsin: z.string().optional(),
  title: z.string(),
  blurb: z.string().optional(),
  kuEnrolled: z.boolean(),
  // The edition's own cover (/images/…), when it is not the English one
  cover: z.string().optional(),
  // The series' name in the language (eyebrows and door titles); default the English one
  seriesName: z.string().optional(),
  // The landing hero's one line, and a short line of tropes under it
  hook: z.string().optional(),
  tagline: z.string().optional(),
  // As the storefront shows it, e.g. "9,99 €"
  price: z.string().optional(),
  separatePrice: z.string().optional(),
  // The edition's own reader reviews; a translated English review is not one
  reviews: z.array(editionReview).default([]),
  // Book landing pages: the doors' copy in the language
  doors: z.object({
    book: editionDoor.optional(),
    seriesStart: editionDoor.optional(),
    sameWorld: editionDoor.optional(),
  }).optional(),
});
const editions = z.object({ de: edition.optional(), fr: edition.optional() }).optional();
// A series' edition is its box set's: the box-set page always shows its blurb
const seriesEdition = edition.extend({ blurb: z.string() });
const seriesEditions = z.object({ de: seriesEdition.optional(), fr: seriesEdition.optional() }).optional();

// Books collection - individual book entries
const books = defineCollection({
  loader: glob({ base: './src/content/books', pattern: '**/*.{md,mdx}' }),
  schema: z.object({
    title: z.string(),
    author: z.string().default('Gwen DeMarco'),
    description: z.string(),
    cover: z.string().optional(),
    series: z.string().optional(),
    seriesOrder: z.number().optional(),
    pubDate: z.coerce.date(),
    rating: z.number().min(0).max(5).default(0),
    ratingCount: z.number().default(0),
    species: z.array(z.string()).default([]),
    heatLevel: z.enum(['mild', 'medium', 'spicy']).default('medium'),
    setting: z.array(z.string()).default([]),
    genres: z.array(z.string()).default([]),
    isKU: z.boolean().default(true),
    amazonUrl: z.string().url().optional(),
    goodreadsUrl: z.string().url().optional(),
    price: z.string().optional(),
    wordCount: z.number().optional(),
    pageCount: z.number().optional(),
    status: z.enum(['published', 'pre-order', 'upcoming', 'draft']).default('published'),
    featured: z.boolean().default(false),
    featured_homepage: z.boolean().default(false),
    featured_text: z.string().optional(),
    languages: z.array(z.object({
      language: z.string(),
      url: z.string().optional(),
    })).optional(),
    hero_image: z.string().optional(),
    // Amazon product IDs for the landing pages' buttons: the Kindle edition, and the
    // paperback (its ASIN, or ISBN-10)
    asin: z.string().optional(),
    paperbackAsin: z.string().optional(),
    editions,
    // Ad landing page at /books/<slug>/landing, built for every book with this block.
    // Three doors, each with KU / Kindle / Print: this book, the start of its series,
    // and another series in the same world.
    landing: z.object({
      hook: z.string(),
      pullQuote: landingReview.optional(),
      reviews: z.array(landingReview).default([]),
      book: landingDoor.optional(),
      seriesStart: landingDoor.optional(),
      sameWorld: landingDoor.extend({
        series: z.string(),
        // The `target` parameter on this door's pixel events and Attribution rows
        target: z.string(),
      }).optional(),
    }).optional(),
  }),
});

// Series collection - book series groupings
const series = defineCollection({
  loader: glob({ base: './src/content/series', pattern: '**/*.{md,mdx}' }),
  schema: z.object({
    title: z.string(),
    description: z.string(),
    cover: z.string().optional(),
    bookCount: z.number(),
    completionStatus: z.enum(['ongoing', 'complete']).default('ongoing'),
    startDate: z.coerce.date(),
    completionDate: z.coerce.date().nullable().optional(),
    species: z.array(z.string()).default([]),
    overallRating: z.number().min(0).max(5).default(0),
    totalRatings: z.number().default(0),
    worldBuilding: z.string().optional(),
    readingOrder: z.array(z.string()).default([]),
    featured: z.boolean().default(false),
    // Box-set landing page (/series/<slug>/box-set)
    boxSetAsin: z.string().optional(),
    // The box set's product slug in Press's Books (its Attribution tags' key); default <series>-box-set
    boxSetSlug: z.string().optional(),
    boxSetBlurb: z.string().optional(),
    boxSetPrice: z.string().optional(),
    boxSetSeparatePrice: z.string().optional(),
    // The box set's own Amazon rating; when set, the English page shows it in place of the series average
    boxSetRating: z.number().min(0).max(5).optional(),
    boxSetRatingCount: z.number().optional(),
    // The box set's editions in other languages (/<lang>/series/<slug>/box-set)
    editions: seriesEditions,
  }),
});

// Blog Categories collection - CMS-managed blog categories
const blogCategories = defineCollection({
  loader: glob({ base: './src/content/blog-categories', pattern: '**/*.{md,mdx}' }),
  schema: z.object({
    title: z.string(),
    description: z.string().optional(),
  }),
});

// Blog collection - blog posts
const blog = defineCollection({
  loader: glob({ base: './src/content/blog', pattern: '**/*.{md,mdx}' }),
  schema: z.object({
    title: z.string(),
    description: z.string(),
    pubDate: z.coerce.date(),
    updatedDate: z.coerce.date().optional(),
    heroImage: z.string().optional(),
    bookSlug: z.string().optional(),
    tags: z.array(z.string()).default([]),
    category: z.string().optional(),
    readingTime: z.string().optional(),
  }),
});

// Testimonials collection - reader reviews
const testimonials = defineCollection({
  loader: glob({ base: './src/content/testimonials', pattern: '**/*.{md,mdx}' }),
  schema: z.object({
    reviewerName: z.string(),
    reviewerPlatform: z.enum(['amazon', 'goodreads', 'bookbub', 'facebook', 'email']).default('amazon'),
    rating: z.number().min(1).max(5),
    quote: z.string(),
    bookTitle: z.string().optional(),
    verified: z.boolean().default(false),
    date: z.coerce.date(),
    featured: z.boolean().default(false),
    category: z.enum(['character-development', 'world-building', 'romance', 'humor', 'overall']).default('overall'),
  }),
});

// Characters collection - character profiles
const characters = defineCollection({
  loader: glob({ base: './src/content/characters', pattern: '**/*.{md,mdx}' }),
  schema: z.object({
    name: z.string(),
    slug: z.string().optional(),
    description: z.string().optional(),
    books: z.array(z.string()).default([]),
    cameos: z.array(z.string()).default([]),
    image: z.string().optional(),
    species: z.string().optional(),
    featured: z.boolean().default(false),
  }),
});

// Species collection - supernatural creature types
const species = defineCollection({
  loader: glob({ base: './src/content/species', pattern: '**/*.{md,mdx}' }),
  schema: z.object({
    name: z.string(),
    slug: z.string().optional(),
    description: z.string().optional(),
    series: z.array(z.string()).default([]),
    image: z.string().optional(),
    physicalTraits: z.string().optional(),
    cultureNotes: z.string().optional(),
    abilities: z.string().optional(),
  }),
});

// Locations collection - settings and places
const locations = defineCollection({
  loader: glob({ base: './src/content/locations', pattern: '**/*.{md,mdx}' }),
  schema: z.object({
    name: z.string(),
    slug: z.string().optional(),
    description: z.string().optional(),
    image: z.string().optional(),
    environmentType: z.string().optional(),
  }),
});

// Settings collection - site configuration
const settings = defineCollection({
  loader: glob({ base: './src/content/settings', pattern: '**/*.{md,mdx}' }),
  schema: z.object({
    siteTitle: z.string().optional(),
    siteDescription: z.string().optional(),
    authorName: z.string().optional(),
    authorBio: z.string().optional(),
    tagline: z.string().optional(),
    socialLinks: z.object({
      facebook: z.string().optional(),
      goodreads: z.string().optional(),
      twitter: z.string().optional(),
      instagram: z.string().optional(),
      email: z.string().optional(),
      amazon: z.string().optional(),
    }).optional(),
    stats: z.object({
      booksPublished: z.number().optional(),
      pagesRead: z.string().optional(),
      readerRatings: z.string().optional(),
      seriesComplete: z.number().optional(),
      averageRating: z.string().optional(),
      totalReviews: z.string().optional(),
      goodreadsRating: z.string().optional(),
      goodreadsReviewCount: z.string().optional(),
      amazonRating: z.string().optional(),
      amazonReviewCount: z.string().optional(),
    }).optional(),
    newsletter: z.object({
      leadMagnetTitle: z.string().optional(),
      leadMagnetDescription: z.string().optional(),
      benefits: z.array(z.string()).optional(),
    }).optional(),
    // Ad landing pages: Meta pixel, Amazon Attribution tags, Press CTR beacon
    metaPixelId: z.string().optional(),
    // The hosts the pixel and the CTR beacon fire on; anywhere else they only log to the console
    pixelHosts: z.array(z.string()).optional(),
    // Amazon Attribution tags per product and door (Press ad_desk_007, written by Ad Desk's
    // Import tags): market → product slug → ku / kindle / print, each the Attribution URL.
    // A landing button takes its product's tag for its door, whatever ad sent the visitor.
    attributionTags: z.record(z.string(), z.record(z.string(), z.object({
      ku: z.string().optional(),
      kindle: z.string().optional(),
      print: z.string().optional(),
    }))).optional(),
    pressCtrEndpoint: z.string().optional(),
    amazonBadge: z.string().optional(),
    // Kindle Unlimited is Kindle+ (2026-10-22): "formerly Kindle Unlimited" shows under
    // the first Kindle+ mention on a page through this date (YYYY-MM-DD), then drops.
    kindlePlusFormerlyUntil: z.union([z.string(), z.date()]).optional(),
  }),
});

const CROP_FOCAL_POINTS = { top: '50,0', center: '50,50', bottom: '50,100' } as const;

// Artwork collection - artwork and illustrations
const artwork = defineCollection({
  loader: glob({ base: './src/content/artwork', pattern: '**/*.{md,mdx}' }),
  schema: z.object({
    title: z.string(),
    image: z.string(),
    description: z.string().optional(),
    book: z.string().optional(),
    featured: z.boolean().default(false),
    // Combined focal point stored as "X,Y" string (e.g., "50,50")
    focal_point: z.string().default('50,50'),
    // Keep backwards compatibility with old fields
    focal_x: z.number().min(0).max(100).optional(),
    focal_y: z.number().min(0).max(100).optional(),
    // Simple crop preset from the CMS; when set it overrides focal_point
    crop: z.enum(['top', 'center', 'bottom']).optional(),
  }).transform((data) => (data.crop ? { ...data, focal_point: CROP_FOCAL_POINTS[data.crop] } : data)),
});

// Pages collection - CMS-editable page content
const pages = defineCollection({
  loader: glob({ base: './src/content/pages', pattern: '**/*.{md,mdx}' }),
  schema: z.object({
    title: z.string(),
    pageType: z.string(),
    hero: z.object({
      title: z.string().optional(),
      tagline: z.string().optional(),
    }).optional(),
    authorBio: z.object({
      mainBio: z.string().optional(),
      secondaryBio: z.string().optional(),
      tertiaryBio: z.string().optional(),
    }).optional(),
    philosophyCards: z.array(z.object({
      icon: z.enum(['sparkles', 'moon', 'fire', 'heart', 'book', 'star', 'ghost', 'wolf', 'magic', 'city']).optional(),
      title: z.string(),
      description: z.string(),
    })).optional(),
    connectSection: z.object({
      title: z.string().optional(),
      description: z.string().optional(),
    }).optional(),
  }),
});

export const collections = {
  books,
  series,
  blogCategories,
  blog,
  testimonials,
  characters,
  species,
  locations,
  settings,
  artwork,
  pages,
};
