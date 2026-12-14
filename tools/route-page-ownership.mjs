const SPA_GENERATOR = "generate-spa-routes.mjs";
const CHECKED_IN_STATIC_SOURCE = "checked-in-static-route-source";
const VANCOUVER_EDMONTON_STATIC_FINALIZER = "finalize-vancouver-edmonton-routes.mjs";
const TITLE_METADATA_NORMALIZER = "normalize-route-title-metadata.mjs";
const FAQ_ARCHITECTURE_FINALIZER = "finalize-route-faq-architecture.mjs";
const ROUTE_PROMO_FINALIZER = "finalize-route-promo.mjs";
const VICTORIA_VANCOUVER_FINALIZER = "finalize-victoria-vancouver-route.mjs";
const HALIFAX_VANCOUVER_STATIC_GENERATOR = "rebuild-halifax-vancouver-routes.mjs";
const CALGARY_TORONTO_STATIC_GENERATOR = "rebuild-calgary-toronto-static-routes.mjs";
const CALGARY_VANCOUVER_STATIC_GENERATOR = "rebuild-calgary-vancouver-static-routes.mjs";
const EDMONTON_TORONTO_STATIC_GENERATOR = "rebuild-edmonton-toronto-static-routes.mjs";
const MONTREAL_TORONTO_STATIC_GENERATOR = "rebuild-montreal-toronto-static-routes.mjs";
const TORONTO_VANCOUVER_STATIC_GENERATOR = "rebuild-toronto-vancouver-static-routes.mjs";
const CALGARY_MONTREAL_STATIC_GENERATOR = "build-calgary-montreal-pages.mjs";
const MONTREAL_CALGARY_STATIC_GENERATOR = "rebuild-montreal-calgary-static-routes.mjs";
const EDMONTON_OTTAWA_STATIC_GENERATOR = "build-edmonton-ottawa-pages.mjs";
const MONTREAL_EDMONTON_STATIC_GENERATOR = "build-montreal-to-edmonton-route.mjs";
const MONTREAL_VICTORIA_STATIC_GENERATOR = "rebuild-montreal-victoria-static-route.mjs";
const OTTAWA_EDMONTON_STATIC_GENERATOR = "rebuild-ottawa-edmonton-static-route.mjs";
const EDMONTON_VANCOUVER_STATIC_GENERATOR = "rebuild-edmonton-vancouver-static-route.mjs";
const BC_WASHINGTON_STATIC_GENERATOR = "rebuild-bc-washington-static-route.mjs";
const TORONTO_VICTORIA_PAIR_BUILDER = "build-toronto-victoria-pages.mjs";
const SEATTLE_VANCOUVER_STATIC_GENERATOR = "rebuild-seattle-vancouver-routes.mjs";
const EDMONTON_MONTREAL_STATIC_GENERATOR = "build-edmonton-to-montreal-route.mjs";
const WINNIPEG_TO_OTTAWA_STATIC_GENERATOR = "build-winnipeg-to-ottawa-route.mjs";
const OTTAWA_TO_WINNIPEG_STATIC_GENERATOR = "build-ottawa-to-winnipeg-route.mjs";
const PHASE4_CALGARY_HALIFAX = "build-calgary-to-halifax-route.mjs";

const ownerGroups = {
  [EDMONTON_MONTREAL_STATIC_GENERATOR]: ["edmonton-to-montreal-movers"],
  [WINNIPEG_TO_OTTAWA_STATIC_GENERATOR]: ["winnipeg-to-ottawa-movers"],
  [OTTAWA_TO_WINNIPEG_STATIC_GENERATOR]: ["ottawa-to-winnipeg-movers"],
  [PHASE4_CALGARY_HALIFAX]: ["calgary-to-halifax-movers"],
  "build-calgary-to-winnipeg-movers-route.mjs": ["calgary-to-winnipeg-movers"],
  "build-winnipeg-to-calgary-movers-route.mjs": ["winnipeg-to-calgary-movers"],
  "build-toronto-to-ottawa-movers-route.mjs": ["toronto-to-ottawa-movers"],
  "build-ottawa-to-toronto-movers-route.mjs": ["ottawa-to-toronto-movers"],
  [SPA_GENERATOR]: [],
  [CALGARY_TORONTO_STATIC_GENERATOR]: [
    "calgary-to-toronto-movers",
    "toronto-to-calgary-movers",
  ],
  [CALGARY_VANCOUVER_STATIC_GENERATOR]: [
    "calgary-to-vancouver-movers",
    "vancouver-to-calgary-movers",
  ],
  [EDMONTON_TORONTO_STATIC_GENERATOR]: [
    "edmonton-to-toronto-movers",
    "toronto-to-edmonton-movers",
  ],
  [MONTREAL_TORONTO_STATIC_GENERATOR]: [
    "montreal-to-toronto-movers",
    "toronto-to-montreal-movers",
  ],
  [TORONTO_VANCOUVER_STATIC_GENERATOR]: [
    "toronto-to-vancouver-movers",
    "vancouver-to-toronto-movers",
  ],
  [CALGARY_MONTREAL_STATIC_GENERATOR]: [
    "calgary-to-montreal-movers",
  ],
  [MONTREAL_CALGARY_STATIC_GENERATOR]: [
    "montreal-to-calgary-movers",
  ],
  "rebuild-winnipeg-ottawa-static-route.mjs": [],
  [EDMONTON_OTTAWA_STATIC_GENERATOR]: [
    "edmonton-to-ottawa-movers",
    "ottawa-to-edmonton-movers",
  ],
  [MONTREAL_EDMONTON_STATIC_GENERATOR]: [
    "montreal-to-edmonton-movers",
  ],
  [MONTREAL_VICTORIA_STATIC_GENERATOR]: [
    "montreal-to-victoria-movers",
    "victoria-to-montreal-movers",
  ],
  [OTTAWA_EDMONTON_STATIC_GENERATOR]: [],
  [EDMONTON_VANCOUVER_STATIC_GENERATOR]: [
    "edmonton-to-vancouver-movers",
  ],
  [BC_WASHINGTON_STATIC_GENERATOR]: [
    "bc-to-washington-movers",
  ],
  [TORONTO_VICTORIA_PAIR_BUILDER]: [
    "toronto-to-victoria-movers",
    "victoria-to-toronto-movers",
  ],
  [SEATTLE_VANCOUVER_STATIC_GENERATOR]: [
    "seattle-to-vancouver-movers",
    "vancouver-to-seattle-movers",
  ],
  "generate-halifax-calgary-route-pages.mjs": ["halifax-to-calgary-movers"],
  "rebuild-halifax-edmonton-routes.mjs": [
    "edmonton-to-halifax-movers",
    "halifax-to-edmonton-movers",
  ],
  "fix-winnipeg-static-routes.mjs": [],
  "rebuild-calgary-ottawa-routes.mjs": [
    "calgary-to-ottawa-movers",
    "ottawa-to-calgary-movers",
  ],
  "rebuild-calgary-winnipeg-routes.mjs": [],
  "rebuild-edmonton-winnipeg-routes.mjs": [
    "edmonton-to-winnipeg-movers",
    "winnipeg-to-edmonton-movers",
  ],
  "rebuild-ottawa-toronto-routes.mjs": [],
  "rebuild-toronto-winnipeg-routes.mjs": [
    "toronto-to-winnipeg-movers",
    "winnipeg-to-toronto-movers",
  ],
  "rebuild-victoria-ottawa-route.mjs": [
    "ottawa-to-victoria-movers",
    "victoria-to-ottawa-movers",
  ],
  "rebuild-winnipeg-modern-routes.mjs": [
    "vancouver-to-winnipeg-movers",
    "winnipeg-to-vancouver-movers",
  ],
  "rebuild-winnipeg-montreal-routes.mjs": [
    "montreal-to-winnipeg-movers",
    "winnipeg-to-montreal-movers",
  ],
  "standardize-montreal-vancouver-routes.mjs": [
    "montreal-to-vancouver-movers",
    "ottawa-to-vancouver-movers",
    "vancouver-to-montreal-movers",
    "vancouver-to-ottawa-movers",
  ],
  "update-halifax-toronto-routes.mjs": [
    "halifax-to-toronto-movers",
    "toronto-to-halifax-movers",
  ],
  [VANCOUVER_EDMONTON_STATIC_FINALIZER]: [
    "vancouver-to-edmonton-movers",
  ],
  [HALIFAX_VANCOUVER_STATIC_GENERATOR]: [
    "halifax-to-vancouver-movers",
    "vancouver-to-halifax-movers",
  ],
  [CHECKED_IN_STATIC_SOURCE]: [
    "maple-ridge",
    "langley",
    "local-movers-langley-bc",
    "calgary-to-edmonton-movers",
    "edmonton-long-distance-movers",
    "edmonton-to-calgary-movers",
    "vancouver-to-bellevue-movers",
    "victoria-to-vancouver-movers",
    "great-canadian-vanlines-agent",
  ],
};

const routeRuntimeEnhancers = {
  "winnipeg-to-ottawa-movers": [
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "ottawa-to-winnipeg-movers": [
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "calgary-to-halifax-movers": [
    "site-copy/assets/conversion-boost.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "ottawa-to-toronto-movers": [
    "site-copy/assets/conversion-boost.js",
    "site-copy/assets/step45-ottawa-toronto.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "toronto-to-ottawa-movers": [
    "site-copy/assets/conversion-boost.js",
    "site-copy/assets/step45-ottawa-toronto.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "maple-ridge": [
    "site-copy/assets/conversion-boost.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "great-canadian-vanlines-agent": [
    "site-copy/assets/conversion-boost.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "toronto-to-vancouver-movers": [
    "site-copy/assets/conversion-boost.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "vancouver-to-toronto-movers": [
    "site-copy/assets/conversion-boost.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "calgary-to-toronto-movers": [
    "site-copy/assets/conversion-boost.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/step01-calgary-toronto-static.js",
    "site-copy/assets/static-chat.js",
  ],
  "toronto-to-calgary-movers": [
    "site-copy/assets/conversion-boost.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/step01-calgary-toronto-static.js",
    "site-copy/assets/static-chat.js",
  ],
  "victoria-to-vancouver-movers": [
    "site-copy/assets/conversion-boost.js",
    "site-copy/assets/step50-victoria-vancouver.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "seattle-to-vancouver-movers": [
    "site-copy/assets/conversion-boost.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "vancouver-to-bellevue-movers": [
    "site-copy/assets/conversion-boost.js",
    "site-copy/assets/step49-seattle-vancouver.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "vancouver-to-seattle-movers": [
    "site-copy/assets/conversion-boost.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "halifax-to-toronto-movers": [
    "site-copy/assets/conversion-boost.js",
    "site-copy/assets/step47-halifax-toronto.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "toronto-to-halifax-movers": [
    "site-copy/assets/conversion-boost.js",
    "site-copy/assets/step47-halifax-toronto.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "montreal-to-toronto-movers": [
    "site-copy/assets/conversion-boost.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "toronto-to-montreal-movers": [
    "site-copy/assets/conversion-boost.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "toronto-to-winnipeg-movers": [
    "site-copy/assets/conversion-boost.js",
    "site-copy/assets/step46-toronto-winnipeg.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "winnipeg-to-toronto-movers": [
    "site-copy/assets/conversion-boost.js",
    "site-copy/assets/step46-toronto-winnipeg.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "calgary-to-winnipeg-movers": [
    "site-copy/assets/conversion-boost.js",
    "site-copy/assets/step44-calgary-winnipeg.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "winnipeg-to-calgary-movers": [
    "site-copy/assets/conversion-boost.js",
    "site-copy/assets/step44-calgary-winnipeg.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "calgary-to-ottawa-movers": [
    "site-copy/assets/conversion-boost.js",
    "site-copy/assets/step42-calgary-ottawa.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "ottawa-to-calgary-movers": [
    "site-copy/assets/conversion-boost.js",
    "site-copy/assets/step42-calgary-ottawa.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "winnipeg-to-montreal-movers": [
    "site-copy/assets/conversion-boost.js",
    "site-copy/assets/step41-winnipeg-montreal.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "montreal-to-winnipeg-movers": [
    "site-copy/assets/conversion-boost.js",
    "site-copy/assets/step41-winnipeg-montreal.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "vancouver-to-winnipeg-movers": [
    "site-copy/assets/conversion-boost.js",
    "site-copy/assets/step40-vancouver-winnipeg.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "winnipeg-to-vancouver-movers": [
    "site-copy/assets/conversion-boost.js",
    "site-copy/assets/step40-vancouver-winnipeg.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "toronto-to-victoria-movers": [
    "site-copy/assets/conversion-boost.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "victoria-to-toronto-movers": [
    "site-copy/assets/conversion-boost.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "calgary-to-edmonton-movers": [
    "site-copy/assets/conversion-boost.js",
    "site-copy/assets/step35-calgary-edmonton.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "edmonton-to-winnipeg-movers": [
    "site-copy/assets/step34-edmonton-winnipeg.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "edmonton-to-calgary-movers": [
    "site-copy/assets/conversion-boost.js",
    "site-copy/assets/step35-calgary-edmonton.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "edmonton-to-ottawa-movers": [
    "site-copy/assets/conversion-boost.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "edmonton-to-vancouver-movers": [
    "site-copy/assets/conversion-boost.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "ottawa-to-edmonton-movers": [
    "site-copy/assets/conversion-boost.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "edmonton-to-toronto-movers": [
    "site-copy/assets/conversion-boost.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "toronto-to-edmonton-movers": [
    "site-copy/assets/conversion-boost.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "calgary-to-vancouver-movers": [
    "site-copy/assets/conversion-boost.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/step02-calgary-vancouver-static.js",
    "site-copy/assets/static-chat.js",
  ],
  "calgary-to-montreal-movers": [
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "vancouver-to-halifax-movers": [
    "site-copy/assets/conversion-boost.js",
    "site-copy/assets/step43-halifax-vancouver.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "halifax-to-vancouver-movers": [
    "site-copy/assets/conversion-boost.js",
    "site-copy/assets/step43-halifax-vancouver.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "montreal-to-victoria-movers": [
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "victoria-to-montreal-movers": [
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "vancouver-to-calgary-movers": [
    "site-copy/assets/conversion-boost.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/step02-calgary-vancouver-static.js",
    "site-copy/assets/static-chat.js",
  ],
  "montreal-to-calgary-movers": [
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "montreal-to-edmonton-movers": [
    "site-copy/assets/conversion-boost.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "winnipeg-to-edmonton-movers": [
    "site-copy/assets/step34-edmonton-winnipeg.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "halifax-to-edmonton-movers": [
    "site-copy/assets/conversion-boost.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
  "edmonton-to-halifax-movers": [
    "site-copy/assets/conversion-boost.js",
    "site-copy/assets/static-nav.js",
    "site-copy/assets/static-chat.js",
  ],
};

const routeRuntimeStyles = {
  "winnipeg-to-ottawa-movers": [
    "site-copy/assets/index-DOGLBY_X.css",
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "ottawa-to-winnipeg-movers": [
    "site-copy/assets/index-DOGLBY_X.css",
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "calgary-to-halifax-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "ottawa-to-toronto-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/step45-ottawa-toronto.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "toronto-to-ottawa-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/step45-ottawa-toronto.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "toronto-to-vancouver-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/step38-toronto-vancouver.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "vancouver-to-toronto-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/step38-toronto-vancouver.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "montreal-to-toronto-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "toronto-to-montreal-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "edmonton-to-toronto-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "toronto-to-edmonton-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "calgary-to-toronto-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/step01-calgary-toronto-static.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "toronto-to-calgary-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/step01-calgary-toronto-static.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "victoria-to-vancouver-movers": [
    "site-copy/assets/step50-victoria-vancouver.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "seattle-to-vancouver-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "vancouver-to-bellevue-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/step49-seattle-vancouver.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "vancouver-to-seattle-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "halifax-to-toronto-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/step47-halifax-toronto.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "toronto-to-halifax-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/step47-halifax-toronto.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "toronto-to-winnipeg-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/step46-toronto-winnipeg.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "winnipeg-to-toronto-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/step46-toronto-winnipeg.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "calgary-to-winnipeg-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/step44-calgary-winnipeg.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "winnipeg-to-calgary-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/step44-calgary-winnipeg.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "calgary-to-ottawa-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/step42-calgary-ottawa.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "ottawa-to-calgary-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/step42-calgary-ottawa.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "winnipeg-to-montreal-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/step41-winnipeg-montreal.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "montreal-to-winnipeg-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/step41-winnipeg-montreal.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "vancouver-to-winnipeg-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/step40-vancouver-winnipeg.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "winnipeg-to-vancouver-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/step40-vancouver-winnipeg.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "toronto-to-victoria-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "victoria-to-toronto-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "calgary-to-edmonton-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/step35-calgary-edmonton.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "edmonton-to-winnipeg-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/step34-edmonton-winnipeg.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "edmonton-to-calgary-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/step35-calgary-edmonton.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "edmonton-to-ottawa-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "edmonton-to-vancouver-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "ottawa-to-edmonton-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "calgary-to-vancouver-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/step33-calgary-vancouver.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "calgary-to-montreal-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "vancouver-to-halifax-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/step43-halifax-vancouver.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "halifax-to-vancouver-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/step43-halifax-vancouver.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "montreal-to-victoria-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "victoria-to-montreal-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "vancouver-to-calgary-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/step33-calgary-vancouver.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "montreal-to-calgary-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "montreal-to-edmonton-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/step36-montreal-calgary.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "winnipeg-to-edmonton-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/step34-edmonton-winnipeg.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "halifax-to-edmonton-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
  "edmonton-to-halifax-movers": [
    "site-copy/assets/conversion-boost.css",
    "site-copy/assets/static-nav.css",
    "site-copy/assets/static-chat.css",
  ],
};

const routePostProcessors = {
  "victoria-to-vancouver-movers": [VICTORIA_VANCOUVER_FINALIZER],
  "calgary-to-edmonton-movers": ["finalize-calgary-edmonton-routes.mjs"],
  "edmonton-to-calgary-movers": ["finalize-calgary-edmonton-routes.mjs"],
  "edmonton-to-vancouver-movers": [],
  "montreal-to-victoria-movers": [],
  "toronto-to-victoria-movers": [],
  "victoria-to-montreal-movers": [],
  "victoria-to-toronto-movers": [],
  "edmonton-to-montreal-movers": [],
  "montreal-to-edmonton-movers": [],
  "edmonton-to-ottawa-movers": [],
  "ottawa-to-edmonton-movers": [],
  "calgary-to-halifax-movers": [],
  "calgary-to-montreal-movers": [],
  "montreal-to-calgary-movers": [],
  "halifax-to-calgary-movers": ["strip-unsupported-route-bootstrap.mjs"],
  "montreal-to-vancouver-movers": ["fix-montreal-vancouver-route.mjs"],
};

const routePostProcessorExclusions = {
  "winnipeg-to-ottawa-movers": [ROUTE_PROMO_FINALIZER, FAQ_ARCHITECTURE_FINALIZER, TITLE_METADATA_NORMALIZER],
  "ottawa-to-winnipeg-movers": [ROUTE_PROMO_FINALIZER, FAQ_ARCHITECTURE_FINALIZER, TITLE_METADATA_NORMALIZER],
  "calgary-to-halifax-movers": [ROUTE_PROMO_FINALIZER, FAQ_ARCHITECTURE_FINALIZER, TITLE_METADATA_NORMALIZER],
  "calgary-to-montreal-movers": [ROUTE_PROMO_FINALIZER],
  "montreal-to-calgary-movers": [ROUTE_PROMO_FINALIZER],
  "edmonton-to-montreal-movers": [FAQ_ARCHITECTURE_FINALIZER, TITLE_METADATA_NORMALIZER],
  "montreal-to-edmonton-movers": [FAQ_ARCHITECTURE_FINALIZER, TITLE_METADATA_NORMALIZER],
  "calgary-to-winnipeg-movers": [FAQ_ARCHITECTURE_FINALIZER, TITLE_METADATA_NORMALIZER],
  "winnipeg-to-calgary-movers": [FAQ_ARCHITECTURE_FINALIZER, TITLE_METADATA_NORMALIZER],
  "toronto-to-ottawa-movers": [FAQ_ARCHITECTURE_FINALIZER, TITLE_METADATA_NORMALIZER],
  "ottawa-to-toronto-movers": [FAQ_ARCHITECTURE_FINALIZER, TITLE_METADATA_NORMALIZER],
};

// Explicit legacy exceptions keep architecture validation strict for new
// contradictions without silently broadening Step 37A into unrelated repairs.
const routeArchitectureExceptions = {
  "ottawa-to-victoria-movers": ["module-bootstrap-on-static"],
};

const staticOwners = new Set([
  CHECKED_IN_STATIC_SOURCE,
  EDMONTON_MONTREAL_STATIC_GENERATOR,
  PHASE4_CALGARY_HALIFAX,
  "build-calgary-to-winnipeg-movers-route.mjs",
  "build-winnipeg-to-calgary-movers-route.mjs",
  "build-toronto-to-ottawa-movers-route.mjs",
  "build-ottawa-to-toronto-movers-route.mjs",
  "generate-halifax-calgary-route-pages.mjs",
  "rebuild-halifax-edmonton-routes.mjs",
  HALIFAX_VANCOUVER_STATIC_GENERATOR,
  CALGARY_TORONTO_STATIC_GENERATOR,
  CALGARY_VANCOUVER_STATIC_GENERATOR,
  VANCOUVER_EDMONTON_STATIC_FINALIZER,
  WINNIPEG_TO_OTTAWA_STATIC_GENERATOR,
  OTTAWA_TO_WINNIPEG_STATIC_GENERATOR,
  "rebuild-calgary-ottawa-routes.mjs",
  "rebuild-calgary-winnipeg-routes.mjs",
  "rebuild-edmonton-winnipeg-routes.mjs",
  "rebuild-ottawa-toronto-routes.mjs",
  "rebuild-toronto-winnipeg-routes.mjs",
  "rebuild-victoria-ottawa-route.mjs",
  "rebuild-winnipeg-modern-routes.mjs",
  "rebuild-edmonton-toronto-static-routes.mjs",
  MONTREAL_TORONTO_STATIC_GENERATOR,
  TORONTO_VANCOUVER_STATIC_GENERATOR,
  CALGARY_MONTREAL_STATIC_GENERATOR,
  EDMONTON_OTTAWA_STATIC_GENERATOR,
  MONTREAL_EDMONTON_STATIC_GENERATOR,
  MONTREAL_VICTORIA_STATIC_GENERATOR,
  OTTAWA_EDMONTON_STATIC_GENERATOR,
  EDMONTON_VANCOUVER_STATIC_GENERATOR,
  BC_WASHINGTON_STATIC_GENERATOR,
  TORONTO_VICTORIA_PAIR_BUILDER,
  SEATTLE_VANCOUVER_STATIC_GENERATOR,
  "rebuild-winnipeg-montreal-routes.mjs",
  "standardize-montreal-vancouver-routes.mjs",
  "update-halifax-toronto-routes.mjs",
]);

export const routePageOwnership = Object.freeze(
  Object.entries(ownerGroups)
    .flatMap(([owner, slugs]) => slugs.map((slug) => Object.freeze({
      routeUrl: `/${slug}/`,
      owner,
      ownerType: owner === CHECKED_IN_STATIC_SOURCE
        ? "checked-in-static-source"
        : owner === VANCOUVER_EDMONTON_STATIC_FINALIZER
          ? "static-finalizer"
          : "full-page-generator",
      postProcessors: Object.freeze(isLongDistanceRouteUrl(`/${slug}/`)
        ? [...(routePostProcessors[slug] ?? []), ...[ROUTE_PROMO_FINALIZER, FAQ_ARCHITECTURE_FINALIZER, TITLE_METADATA_NORMALIZER].filter((script) => !(routePostProcessorExclusions[slug] ?? []).includes(script))]
        : []),
      runtimeEnhancers: Object.freeze(routeRuntimeEnhancers[slug] ?? ["site-copy/assets/conversion-boost.js"]),
      runtimeStyles: Object.freeze(routeRuntimeStyles[slug] ?? []),
      architectureExceptions: Object.freeze(routeArchitectureExceptions[slug] ?? []),
      rendering: slug === "great-canadian-vanlines-agent"
        ? "static"
        : isLongDistanceRouteUrl(`/${slug}/`)
        ? (staticOwners.has(owner) ? "static" : "react-spa")
        : "hybrid",
      status: "active",
    })))
    .sort((a, b) => a.routeUrl.localeCompare(b.routeUrl)),
);

export const routeOwnershipByUrl = new Map(routePageOwnership.map((entry) => [entry.routeUrl, entry]));
export const routeOwnerGroups = Object.freeze(ownerGroups);
export const spaGenerator = SPA_GENERATOR;
export const checkedInStaticSource = CHECKED_IN_STATIC_SOURCE;

export function normalizeRouteUrl(route) {
  const value = String(route).replaceAll("\\", "/");
  const slug = value.replace(/^.*?\/?([a-z0-9-]+-to-[a-z0-9-]+-movers)\/?(?:index\.html)?$/, "$1");
  return `/${slug.replace(/^\/+|\/+$/g, "")}/`;
}

export function routesOwnedBy(owner) {
  return routePageOwnership.filter((entry) => entry.owner === owner).map((entry) => entry.routeUrl);
}

export function isLongDistanceRouteUrl(route) {
  return /^\/[a-z0-9]+(?:-[a-z0-9]+)*-to-[a-z0-9]+(?:-[a-z0-9]+)*-movers\/$/.test(normalizeRouteUrl(route));
}
