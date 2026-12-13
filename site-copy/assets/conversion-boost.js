(function () {
  var PHONE_DISPLAY = "1-877-485-6683";
  var PHONE_LINK = "tel:18774856683";
  var CONTACT_URL = "/contact/";
  var GOOGLE_MAPS_ADDRESS_URL =
    "https://www.google.com/maps/search/?api=1&query=Unit%2016%2091%20Golden%20Dr%20Coquitlam%20BC%20V3K%206R2";

  function installMobileNavChatMutualExclusion() {
    document.addEventListener("click", function (event) {
      if (!window.matchMedia || !window.matchMedia("(max-width: 1023px)").matches) return;
      var target = event.target && event.target.closest ? event.target.closest("button") : null;
      if (!target) return;

      var chatOpening = /^(open chat assistant|open chat)$/i.test(target.getAttribute("aria-label") || "");
      var navTrigger = target.matches('header button[aria-label="Open menu"]');

      function chatButton() {
        return document.querySelector('button[aria-label="Close chat"], button[aria-label="Close chat assistant"]');
      }

      function navIsOpen() {
        var trigger = document.querySelector('header button[aria-label="Open menu"]');
        return !!trigger && trigger.getAttribute("aria-expanded") === "true";
      }

      function closeNav() {
        var staticClose = document.querySelector('.pcm-static-mobile.is-open button[aria-label="Close menu"]');
        if (staticClose) {
          staticClose.click();
          return;
        }
        var trigger = document.querySelector('header button[aria-label="Open menu"]');
        var dialog = document.querySelector('[role="dialog"]');
        var dialogClose = dialog && dialog.querySelector("button");
        if (trigger && trigger.getAttribute("aria-expanded") === "true" && dialogClose) dialogClose.click();
      }

      if (chatOpening && navIsOpen()) {
        closeNav();
      } else if (navTrigger && target.getAttribute("aria-expanded") !== "true") {
        var openChat = chatButton();
        if (openChat) openChat.click();
      }
    }, true);
  }

  installMobileNavChatMutualExclusion();

  // One route-data source for both forms created by this runtime and forms
  // already rendered by the SPA/static page. Every audited directional route
  // and city hub is explicit so a missing mapping cannot masquerade as a real
  // Toronto-to-Calgary move.
  function directionalFormDefaults(from, to) {
    return { from: from, to: to, fromPlaceholder: from, toPlaceholder: to };
  }

  function hubFormDefaults(from) {
    return { from: from, to: "", fromPlaceholder: from, toPlaceholder: "City, Province" };
  }

  var ROUTE_FORM_DEFAULTS = {
    "/bc-to-washington-movers/": directionalFormDefaults("British Columbia", "Washington State"),
    "/calgary-to-edmonton-movers/": directionalFormDefaults("Calgary, AB", "Edmonton, AB"),
    "/calgary-to-halifax-movers/": directionalFormDefaults("Calgary, AB", "Halifax, NS"),
    "/calgary-to-montreal-movers/": directionalFormDefaults("Calgary, AB", "Montreal, QC"),
    "/calgary-to-ottawa-movers/": directionalFormDefaults("Calgary, AB", "Ottawa, ON"),
    "/calgary-to-toronto-movers/": directionalFormDefaults("Calgary, AB", "Toronto, ON"),
    "/calgary-to-vancouver-movers/": directionalFormDefaults("Calgary, AB", "Vancouver, BC"),
    "/calgary-to-winnipeg-movers/": directionalFormDefaults("Calgary, AB", "Winnipeg, MB"),
    "/edmonton-to-calgary-movers/": directionalFormDefaults("Edmonton, AB", "Calgary, AB"),
    "/edmonton-to-halifax-movers/": directionalFormDefaults("Edmonton, AB", "Halifax, NS"),
    "/edmonton-to-montreal-movers/": directionalFormDefaults("Edmonton, AB", "Montreal, QC"),
    "/edmonton-to-ottawa-movers/": directionalFormDefaults("Edmonton, AB", "Ottawa, ON"),
    "/edmonton-to-toronto-movers/": directionalFormDefaults("Edmonton, AB", "Toronto, ON"),
    "/edmonton-to-vancouver-movers/": directionalFormDefaults("Edmonton, AB", "Vancouver, BC"),
    "/edmonton-to-winnipeg-movers/": directionalFormDefaults("Edmonton, AB", "Winnipeg, MB"),
    "/halifax-to-calgary-movers/": directionalFormDefaults("Halifax, NS", "Calgary, AB"),
    "/halifax-to-edmonton-movers/": directionalFormDefaults("Halifax, NS", "Edmonton, AB"),
    "/halifax-to-toronto-movers/": directionalFormDefaults("Halifax, NS", "Toronto, ON"),
    "/halifax-to-vancouver-movers/": directionalFormDefaults("Halifax, NS", "Vancouver, BC"),
    "/montreal-to-calgary-movers/": directionalFormDefaults("Montreal, QC", "Calgary, AB"),
    "/montreal-to-edmonton-movers/": directionalFormDefaults("Montreal, QC", "Edmonton, AB"),
    "/montreal-to-toronto-movers/": directionalFormDefaults("Montreal, QC", "Toronto, ON"),
    "/montreal-to-vancouver-movers/": directionalFormDefaults("Montreal, QC", "Vancouver, BC"),
    "/montreal-to-victoria-movers/": directionalFormDefaults("Montreal, QC", "Victoria, BC"),
    "/montreal-to-winnipeg-movers/": directionalFormDefaults("Montreal, QC", "Winnipeg, MB"),
    "/ottawa-to-calgary-movers/": directionalFormDefaults("Ottawa, ON", "Calgary, AB"),
    "/ottawa-to-edmonton-movers/": directionalFormDefaults("Ottawa, ON", "Edmonton, AB"),
    "/ottawa-to-toronto-movers/": directionalFormDefaults("Ottawa, ON", "Toronto, ON"),
    "/ottawa-to-vancouver-movers/": directionalFormDefaults("Ottawa, ON", "Vancouver, BC"),
    "/ottawa-to-victoria-movers/": directionalFormDefaults("Ottawa, ON", "Victoria, BC"),
    "/ottawa-to-winnipeg-movers/": directionalFormDefaults("Ottawa, ON", "Winnipeg, MB"),
    "/seattle-to-vancouver-movers/": directionalFormDefaults("Seattle, WA", "Vancouver, BC"),
    "/toronto-to-calgary-movers/": directionalFormDefaults("Toronto, ON", "Calgary, AB"),
    "/toronto-to-edmonton-movers/": directionalFormDefaults("Toronto, ON", "Edmonton, AB"),
    "/toronto-to-halifax-movers/": directionalFormDefaults("Toronto, ON", "Halifax, NS"),
    "/toronto-to-montreal-movers/": directionalFormDefaults("Toronto, ON", "Montreal, QC"),
    "/toronto-to-ottawa-movers/": directionalFormDefaults("Toronto, ON", "Ottawa, ON"),
    "/toronto-to-vancouver-movers/": directionalFormDefaults("Toronto, ON", "Vancouver, BC"),
    "/toronto-to-victoria-movers/": directionalFormDefaults("Toronto, ON", "Victoria, BC"),
    "/toronto-to-winnipeg-movers/": directionalFormDefaults("Toronto, ON", "Winnipeg, MB"),
    "/vancouver-to-bellevue-movers/": directionalFormDefaults("Vancouver, BC", "Bellevue, WA"),
    "/vancouver-to-calgary-movers/": directionalFormDefaults("Vancouver, BC", "Calgary, AB"),
    "/vancouver-to-edmonton-movers/": directionalFormDefaults("Vancouver, BC", "Edmonton, AB"),
    "/vancouver-to-halifax-movers/": directionalFormDefaults("Vancouver, BC", "Halifax, NS"),
    "/vancouver-to-montreal-movers/": directionalFormDefaults("Vancouver, BC", "Montreal, QC"),
    "/vancouver-to-ottawa-movers/": directionalFormDefaults("Vancouver, BC", "Ottawa, ON"),
    "/vancouver-to-seattle-movers/": directionalFormDefaults("Vancouver, BC", "Seattle, WA"),
    "/vancouver-to-toronto-movers/": directionalFormDefaults("Vancouver, BC", "Toronto, ON"),
    "/vancouver-to-winnipeg-movers/": directionalFormDefaults("Vancouver, BC", "Winnipeg, MB"),
    "/victoria-to-montreal-movers/": directionalFormDefaults("Victoria, BC", "Montreal, QC"),
    "/victoria-to-ottawa-movers/": directionalFormDefaults("Victoria, BC", "Ottawa, ON"),
    "/victoria-to-toronto-movers/": directionalFormDefaults("Victoria, BC", "Toronto, ON"),
    "/winnipeg-to-calgary-movers/": directionalFormDefaults("Winnipeg, MB", "Calgary, AB"),
    "/winnipeg-to-edmonton-movers/": directionalFormDefaults("Winnipeg, MB", "Edmonton, AB"),
    "/winnipeg-to-montreal-movers/": directionalFormDefaults("Winnipeg, MB", "Montreal, QC"),
    "/winnipeg-to-ottawa-movers/": directionalFormDefaults("Winnipeg, MB", "Ottawa, ON"),
    "/winnipeg-to-toronto-movers/": directionalFormDefaults("Winnipeg, MB", "Toronto, ON"),
    "/winnipeg-to-vancouver-movers/": directionalFormDefaults("Winnipeg, MB", "Vancouver, BC"),

    "/calgary-long-distance-movers/": hubFormDefaults("Calgary, AB"),
    "/edmonton-long-distance-movers/": hubFormDefaults("Edmonton, AB"),
    "/halifax-long-distance-movers/": hubFormDefaults("Halifax, NS"),
    "/long-distance-movers-edmonton/": hubFormDefaults("Edmonton, AB"),
    "/long-distance-movers-halifax/": hubFormDefaults("Halifax, NS"),
    "/long-distance-movers-montreal/": hubFormDefaults("Montreal, QC"),
    "/long-distance-movers-ottawa/": hubFormDefaults("Ottawa, ON"),
    "/long-distance-movers-toronto/": hubFormDefaults("Toronto, ON"),
    "/long-distance-movers-victoria/": hubFormDefaults("Victoria, BC"),
    "/montreal-long-distance-movers/": hubFormDefaults("Montreal, QC"),
    "/ottawa-long-distance-movers/": hubFormDefaults("Ottawa, ON"),
    "/toronto-long-distance-movers/": hubFormDefaults("Toronto, ON"),
    "/vancouver-long-distance-movers/": hubFormDefaults("Vancouver, BC"),
    "/victoria-long-distance-movers/": hubFormDefaults("Victoria, BC"),
    "/winnipeg-long-distance-movers/": hubFormDefaults("Winnipeg, MB"),

    "/corporate-moves-employee-relocation-in-coquitlam-bc/": { from: "", to: "", fromPlaceholder: "", toPlaceholder: "" },
    "/port-moody/": { from: "Port Moody, BC", to: "", fromPlaceholder: "Port Moody, BC", toPlaceholder: "City or province" },
  };

  var HOMEPAGE_FORM_DEFAULTS = directionalFormDefaults("Toronto, ON", "Calgary, AB");
  var NEUTRAL_FORM_DEFAULTS = {
    from: "",
    to: "",
    fromPlaceholder: "City, Province",
    toPlaceholder: "City, Province",
  };

  function getRouteFormDefaults(path) {
    if (path === "/") return HOMEPAGE_FORM_DEFAULTS;
    return ROUTE_FORM_DEFAULTS[path] || NEUTRAL_FORM_DEFAULTS;
  }

  // Track only a confirmed successful final estimate request. The short estimate
  // form stores intent and navigates to /contact/; it does not call this endpoint.
  function installEstimateConversionTracking() {
    if (window.__pcmEstimateConversionTrackingInstalled) return;
    window.__pcmEstimateConversionTrackingInstalled = true;

    var originalFetch = window.fetch;
    if (typeof originalFetch !== "function") return;

    window.fetch = function () {
      var args = arguments;
      var request = args[0];
      var requestUrl = typeof request === "string" ? request : request && request.url;
      var isEstimateRequest = /\/api\/trpc\/contact\.submit(?:[/?]|$)/i.test(requestUrl || "");

      return originalFetch.apply(this, args).then(function (response) {
        if (!isEstimateRequest || !response || !response.ok) return response;

        response.clone().text().then(function (body) {
          if (!/"success"\s*:\s*true|Estimate request received/i.test(body)) return;
          if (window.__pcmEstimateSubmittedSent) return;
          window.__pcmEstimateSubmittedSent = true;

          if (typeof window.gtag === "function") {
            window.gtag("event", "estimate_submitted", {
              event_category: "estimate",
              conversion_type: "estimate_request",
            });
          }
          if (typeof window.oaiq === "function") {
            window.oaiq(
              "measure",
              "lead_created",
              { type: "customer_action" }
            );
          }
        }).catch(function () {
          // A response that cannot be confirmed as successful is not a conversion.
        });

        return response;
      });
    };
  }

  var TARGETS = {
    "/": {
      eyebrow: "Free moving estimate",
      title: "Start your move with a fast, no-obligation estimate.",
      body: "Tell us the basics and we will help price the right crew, truck, and plan for your local or long-distance move.",
    },
    "/long-distance/": {
      eyebrow: "Long-distance moving estimate",
      title: "Planning a move across Canada? Start your estimate here.",
      body: "Get help with route timing, shipment size, packing, valuation coverage, and realistic long-distance pricing.",
    },
    "/long-distance-moving-cost-canada/": {
      eyebrow: "Free moving estimate",
      title: "Start your move with a fast, no-obligation estimate.",
      body: "Tell us the basics and we will help price the right crew, truck, and plan for your local or long-distance move.",
    },
    "/calgary-to-toronto-movers/": {
      eyebrow: "Free moving estimate",
      title: "Get a Calgary to Toronto quote.",
      body: "Share your origin, destination, home size, and preferred date so Purely Canadian Movers can help with a realistic estimate.",
    },
    "/edmonton-to-toronto-movers/": {
      eyebrow: "Free moving estimate",
      title: "Get an Edmonton to Toronto quote.",
      body: "Share your origin, destination, home size, and preferred date so Purely Canadian Movers can help with a realistic estimate.",
    },
    "/edmonton-to-vancouver-movers/": {
      eyebrow: "Free moving estimate",
      title: "Get an Edmonton to Vancouver quote.",
      body: "Share your origin, destination, home size, and preferred date so Purely Canadian Movers can help with a realistic estimate.",
    },
    "/vancouver-to-edmonton-movers/": {
      eyebrow: "Free moving estimate",
      title: "Get a Vancouver to Edmonton quote.",
      body: "Share your origin, destination, home size, and preferred date so Purely Canadian Movers can help with a realistic estimate.",
    },
    "/toronto-to-edmonton-movers/": {
      eyebrow: "Free moving estimate",
      title: "Get a Toronto to Edmonton quote.",
      body: "Share your origin, destination, home size, and preferred date so Purely Canadian Movers can help with a realistic estimate.",
    },
    "/toronto-to-calgary-movers/": {
      eyebrow: "Free moving estimate",
      title: "Get a Toronto to Calgary quote.",
      body: "Share your origin, destination, home size, and preferred date so Purely Canadian Movers can help with a realistic estimate.",
    },
    "/montreal-to-victoria-movers/": {
      eyebrow: "Free moving estimate",
      title: "Get a Montreal to Victoria quote.",
      body: "Share your origin, destination, home size, and preferred date so Purely Canadian Movers can help with a realistic estimate.",
    },
    "/victoria-to-montreal-movers/": {
      eyebrow: "Free moving estimate",
      title: "Get a Victoria to Montreal quote.",
      body: "Share your origin, destination, home size, and preferred date so Purely Canadian Movers can help with a realistic estimate.",
    },
    "/local/": {
      eyebrow: "Metro Vancouver local move",
      title: "Get a local moving estimate for Metro Vancouver.",
      body: "Book a direct mover with no subcontractors for apartments, condos, houses, offices, and furniture moves.",
    },
    "/maple-ridge/": {
      eyebrow: "Maple Ridge movers",
      title: "Get a Maple Ridge moving estimate from a direct local mover.",
      body: "Plan a house, condo, apartment, or long-distance move in Maple Ridge with a family-owned mover serving the Lower Mainland since 1991.",
    },
    "/local-movers-in-coquitlam-bc/": {
      eyebrow: "Coquitlam local movers",
      title: "Get a local moving estimate in Coquitlam.",
      body: "Move within Coquitlam, Port Coquitlam, Port Moody, Burnaby, New Westminster, or the Tri-Cities with no subcontractors and direct accountability.",
    },
    "/coquitlam-bc/": {
      eyebrow: "Coquitlam movers",
      title: "Get a Coquitlam moving estimate from a local team.",
      body: "Purely Canadian Movers is based in Coquitlam and helps with local, packing, office, storage, and long-distance moves.",
    },
    "/coquitlam/": {
      eyebrow: "Coquitlam movers",
      title: "Plan your Coquitlam local or long-distance move.",
      body: "Get help with Coquitlam local moves, packing, storage, office moves, and long-distance relocation across BC and Canada.",
    },
    "/packing-service-in-coquitlam-bc/": {
      eyebrow: "Coquitlam packing services",
      title: "Get packing help for a Coquitlam move.",
      body: "Plan full packing, partial packing, fragile-only packing, unpacking, supplies, storage timing, and moving day access with a direct Coquitlam mover.",
    },
    "/testimonials/": {
      eyebrow: "Customer trust",
      title: "Compare our moving company before you request an estimate.",
      body: "Review the proof behind Purely Canadian Movers: family-owned since 1991, BBB Accredited, no subcontractors, and local service from Coquitlam across Metro Vancouver.",
    },
    "/local-movers-in-vancouver-bc/": {
      eyebrow: "Vancouver local movers",
      title: "Get a Vancouver local moving estimate from a direct mover.",
      body: "Plan a condo, apartment, house, office, packing, or storage-supported move in Vancouver with no subcontractors and clear valuation options.",
    },
    "/local-movers-surrey-bc/": {
      eyebrow: "Surrey local movers",
      title: "Get a Surrey local moving estimate from a direct Metro Vancouver mover.",
      body: "Plan a house, condo, apartment, townhouse, office, packing, or storage-supported move in Surrey with no subcontractors and direct accountability.",
    },
    "/port-coquitlam/": {
      eyebrow: "Port Coquitlam movers",
      title: "Plan a Port Coquitlam move with a Tri-Cities moving team.",
      body: "Get help with Port Coquitlam homes, condos, townhomes, packing, storage, and long-distance moves from a Coquitlam-based mover.",
    },
    "/storage/": {
      eyebrow: "Moving and storage",
      title: "Add storage to your local or long-distance move.",
      body: "Coordinate packing, pickup, storage timing, delivery, valuation coverage, and moving logistics with one accountable team.",
    },
    "/packing/": {
      eyebrow: "Packing services",
      title: "Get packing help for a local or long-distance move.",
      body: "Plan full packing, partial packing, fragile-only packing, supplies, unpacking, storage timing, and moving day access.",
    },
    "/canada-usa/": {
      eyebrow: "Canada-USA movers",
      title: "Plan a cross-border move with direct moving accountability.",
      body: "Get help with Canada-USA moving logistics, packing, valuation coverage, route timing, and customs-aware planning.",
    },
    "/cross-country-movers/": {
      eyebrow: "Cross-country movers",
      title: "Plan a coast-to-coast move with a trusted Canadian mover.",
      body: "Compare route timing, shipment size, valuation coverage, packing, storage, and written estimate details before booking.",
    },
    "/long-distance/": {
      eyebrow: "Long-distance moving estimate",
      title: "Planning a move across Canada? Start your estimate here.",
      body: "Get help with route timing, shipment size, packing, valuation coverage, and realistic long-distance pricing.",
    },
    "/overseas/": {
      eyebrow: "Overseas moving",
      title: "Plan an international move with careful packing and coordination.",
      body: "Get help with overseas moving preparation, packing, documentation planning, valuation options, and destination coordination.",
    },
    "/x-country/": {
      eyebrow: "Cross-country moving cost",
      title: "Use the cost guide, then request a cross-country estimate.",
      body: "Plan long-distance moving costs with better detail on route timing, shipment size, packing, storage, and valuation coverage.",
    },
    "/office/": {
      eyebrow: "Office movers",
      title: "Plan an office move with a direct Metro Vancouver mover.",
      body: "Coordinate desks, equipment, files, elevators, building access, after-hours timing, storage, and valuation coverage.",
    },
    "/office-movers-in-vancouver-bc/": {
      eyebrow: "Vancouver office movers",
      title: "Plan a Vancouver office move with direct accountability.",
      body: "Coordinate commercial moving, elevators, loading access, phased timing, furniture, equipment, storage, and valuation coverage.",
    },
    "/corporate-moves-employee-relocation-in-coquitlam-bc/": {
      eyebrow: "Corporate relocation",
      title: "Plan Coquitlam employee relocation with a direct moving company.",
      body: "Support employee moves, office relocation, packing, storage, long-distance coordination, and clear accountability from one team.",
    },
    "/surrey/": {
      eyebrow: "Surrey movers",
      title: "Plan your Surrey move with local and long-distance support.",
      body: "Get help with local Surrey moves, long-distance routes, packing, storage, access planning, and a written estimate from our Coquitlam-based team.",
    },
    "/local-movers-burnaby-bc/": {
      eyebrow: "Burnaby local movers",
      title: "Get a Burnaby moving estimate for condos, apartments, and houses.",
      body: "Plan a Burnaby move with a direct moving company experienced with elevator bookings, loading zones, strata rules, and Metro Vancouver building access.",
    },
    "/burnaby/": {
      eyebrow: "Burnaby movers",
      title: "Plan your Burnaby move with a Metro Vancouver moving team.",
      body: "Get help with Burnaby local moves, condo towers, apartment moves, packing, storage, office moving, and long-distance relocation.",
    },
    "/local-movers-north-vancouver-bc/": {
      eyebrow: "North Vancouver local movers",
      title: "Get a North Vancouver moving estimate for condos, apartments, and houses.",
      body: "Plan a North Shore move with a direct moving company experienced with elevator bookings, loading access, strata rules, and Metro Vancouver routes.",
    },
    "/local-movers-white-rock-bc/": {
      eyebrow: "White Rock local movers",
      title: "Get a White Rock moving estimate for condos, houses, and seniors moves.",
      body: "Plan a White Rock move with help for beach-area access, condo elevators, parking, packing, storage, and Lower Mainland routes.",
    },
    "/north-vancouver/": {
      eyebrow: "North Vancouver movers",
      title: "Plan your North Vancouver move with a Metro Vancouver moving team.",
      body: "Get help with North Vancouver local moves, condo towers, apartment moves, packing, storage, office moving, and long-distance relocation.",
    },
    "/white-rock/": {
      eyebrow: "White Rock movers",
      title: "Plan your White Rock move with a Lower Mainland moving team.",
      body: "Get help with White Rock local moves, condos, seniors moves, packing, storage, office moving, and long-distance relocation.",
    },
    "/port-moody/": {
      eyebrow: "Port Moody movers",
      title: "Plan your Port Moody move with a Tri-Cities moving team.",
      body: "Get help with Port Moody apartments, condos, townhomes, packing, storage, office moves, and long-distance relocation.",
    },
    "/toronto-to-montreal-movers/": {
      eyebrow: "FREE MOVING ESTIMATE",
      title: "Get a Toronto to Montreal quote.",
      body: "Planning a long-distance move from Toronto, ON to Montreal, QC? Purely Canadian Movers can help you compare realistic pricing, transit timing, packing, storage, Declared Value Protection options, and written estimate details before moving day.",
    },
    "/montreal-to-toronto-movers/": {
      eyebrow: "FREE MOVING ESTIMATE",
      title: "Get a Montreal to Toronto quote.",
      body: "Planning a long-distance move from Montreal, QC to Toronto, ON? Purely Canadian Movers can help you compare realistic pricing, transit timing, packing, storage, Declared Value Protection options, and written estimate details before moving day.",
    },
    "/ottawa-to-toronto-movers/": {
      eyebrow: "FREE MOVING ESTIMATE",
      title: "Get an Ottawa to Toronto quote.",
      body: "Planning a long-distance move from Ottawa, ON to Toronto, ON? Purely Canadian Movers can help you compare realistic pricing, transit timing, packing, storage, Declared Value Protection options, and written estimate details before moving day.",
    },
    "/toronto-to-ottawa-movers/": {
      eyebrow: "FREE MOVING ESTIMATE",
      title: "Get a Toronto to Ottawa quote.",
      body: "Planning a long-distance move from Toronto, ON to Ottawa, ON? Purely Canadian Movers can help you compare realistic pricing, transit timing, packing, storage, Declared Value Protection options, and written estimate details before moving day.",
    },
  };

  var TITLE_OVERRIDES = {
    "/": "Vancouver Movers | Local & Long-Distance Moving",
    "/about/": "About Purely Canadian Movers | Coquitlam Moving Company",
    "/admin/blog/": "Blog Admin | Purely Canadian Movers",
    "/admin/login/": "Admin Login | Purely Canadian Movers",
    "/bc-to-washington-movers/": "BC to Washington Movers | Cross-Border Moving",
    "/blog/": "Moving Tips Blog | Purely Canadian Movers",
    "/canada-usa/": "Canada-USA Movers | Cross-Border Moving Services",
    "/contact/": "Free Moving Estimate | Metro Vancouver Movers",
    "/corporate-moves-employee-relocation-in-coquitlam-bc/": "Corporate Movers Coquitlam BC | Employee Relocation",
    "/cross-country-movers/": "Cross-Country Movers Canada | Coast-to-Coast Moving",
    "/cross-country-moving-guide/": "Cross-Country Moving Guide | Canada Moving Tips",
    "/distance/": "Long-Distance Moving Services Canada | Free Estimates",
    "/how-to-choose-a-mover/": "How to Choose a Mover in Canada | Moving Guide",
    "/local-movers-in-coquitlam-bc/": "Local Movers Coquitlam BC | Direct Moving Company",
    "/coquitlam/": "Coquitlam Movers | Local & Long-Distance Moving Since 1991",
    "/local-movers-in-vancouver-bc/": "Local Movers Vancouver BC | Homes, Condos & Apartments",
    "/local-movers-richmond-bc/": "Local Movers Richmond BC | Homes, Condos & Apartments",
    "/local-movers-surrey-bc/": "Local Movers Surrey BC | Homes, Condos & Apartments",
    "/long-distance-moving-cost-canada/": "Moving Cost Guide Canada",
    "/long-distance/": "Long-Distance Movers Canada | Cross-Country Moving",
    "/calgary-long-distance-movers/": "Calgary Long-Distance Movers",
    "/calgary-to-toronto-movers/": "Calgary to Toronto Movers | Purely Canadian Movers",
    "/calgary-to-vancouver-movers/": "Calgary to Vancouver Movers | Alberta to BC Moving",
    "/calgary-to-halifax-movers/": "Calgary to Halifax Movers | Cross-Canada Moving",
    "/calgary-to-winnipeg-movers/": "Calgary to Winnipeg Movers | Cost, Transit Time & Estimate",
    "/edmonton-long-distance-movers/": "Edmonton Long-Distance Movers | Cross-Canada Moving",
    "/edmonton-to-toronto-movers/": "Edmonton to Toronto Moving Cost | Movers, Prices & Transit Time",
    "/edmonton-to-vancouver-movers/": "Edmonton to Vancouver Movers | Alberta to BC Moving",
    "/edmonton-to-montreal-movers/": "Edmonton to Montreal Moving Cost | Movers, Prices & Transit Time",
    "/edmonton-to-ottawa-movers/": "Edmonton to Ottawa Movers | Long-Distance Moving",
    "/halifax-long-distance-movers/": "Halifax Long-Distance Movers | Cross-Canada Moving",
    "/halifax-to-toronto-movers/": "Halifax to Toronto Movers | Long-Distance Moving",
    "/halifax-to-calgary-movers/": "Halifax to Calgary Movers | Cross-Canada Moving",
    "/long-distance-movers-montreal/": "Montreal Long-Distance Movers | Cross-Canada Moving",
    "/montreal-to-calgary-movers/": "Montreal to Calgary Movers | Cross-Canada Moving",
    "/montreal-to-edmonton-movers/": "Montreal to Edmonton Moving Cost | Movers, Prices & Transit Time",
    "/montreal-to-toronto-movers/": "Montreal to Toronto Movers | Long-Distance Moving",
    "/montreal-to-vancouver-movers/": "Montreal to Vancouver Moving Cost | Movers, Prices & Transit Time",
    "/montreal-to-victoria-movers/": "Montreal to Victoria & Nanaimo Movers | Purely Canadian Movers",
    "/winnipeg-to-montreal-movers/": "Winnipeg to Montreal Movers | Cost, Transit Time & Estimate",
    "/montreal-to-winnipeg-movers/": "Montreal to Winnipeg Movers | Cost, Transit Time & Estimate",
    "/victoria-to-montreal-movers/": "Victoria to Montreal Movers | Long-Distance Moving",
    "/movers-calgary-to-edmonton/": "Calgary to Edmonton Movers | Alberta Moving Route",
    "/movers-edmonton-to-calgary/": "Edmonton to Calgary Movers | Alberta Moving Route",
    "/movers-edmonton-to-toronto/": "Edmonton to Toronto Moving Cost | Movers, Prices & Transit Time",
    "/movers-vancouver-to-halifax/": "Vancouver to Halifax Movers | Coast-to-Coast Moving",
    "/office-movers-burnaby-bc/": "Office Movers Burnaby BC | Commercial Moving",
    "/office-movers-in-vancouver-bc/": "Office Movers Vancouver BC | Corporate Moving",
    "/office-movers-langley-bc/": "Office Movers Langley BC | Commercial Moving",
    "/office-movers-richmond-bc/": "Office Movers Richmond BC | Commercial Moving",
    "/office-movers-surrey-bc/": "Office Movers Surrey BC | Commercial Moving",
    "/office-movers-vancouver-bc/": "Office Movers Vancouver BC | Commercial Moving",
    "/office/": "Office Movers Metro Vancouver | Corporate Moving",
    "/ottawa-long-distance-movers/": "Ottawa Long-Distance Movers | Cross-Canada Moving",
    "/calgary-to-ottawa-movers/": "Calgary to Ottawa Movers | Cost, Transit Time & Estimate",
    "/ottawa-to-calgary-movers/": "Ottawa to Calgary Movers | Cost, Transit Time & Estimate",
    "/ottawa-to-edmonton-movers/": "Ottawa to Edmonton Movers | Long-Distance Moving",
    "/ottawa-to-toronto-movers/": "Ottawa to Toronto Movers | Cost, Transit Time & Estimate",
    "/toronto-to-ottawa-movers/": "Toronto to Ottawa Movers | Cost, Transit Time & Estimate",
    "/ottawa-to-vancouver-movers/": "Ottawa to Vancouver Moving Cost | Movers, Prices & Transit Time",
    "/ottawa-to-victoria-movers/": "Ottawa to Victoria & Nanaimo Movers | Purely Canadian Movers",
    "/our-network/": "Moving Network Across Canada | Purely Canadian Movers",
    "/overseas/": "Overseas Moving Services | International Movers Vancouver",
    "/packing-service-in-coquitlam-bc/": "Packing Services Coquitlam BC | Moving & Unpacking",
    "/packing-services-burnaby-bc/": "Packing Services Burnaby BC | Moving & Unpacking",
    "/packing-services-coquitlam-bc/": "Packing Services Coquitlam BC | Moving & Unpacking",
    "/packing-services-langley-bc/": "Packing Services Langley BC | Moving & Unpacking",
    "/packing-services-richmond-bc/": "Packing Services Richmond BC | Moving & Unpacking",
    "/packing-services-surrey-bc/": "Packing Services Surrey BC | Moving & Unpacking",
    "/packing-services-vancouver-bc/": "Packing Services Vancouver BC | Moving & Unpacking",
    "/packing/": "Packing Services Metro Vancouver | Moving & Unpacking",
    "/pitt-meadows/": "Pitt Meadows Movers | Local & Long-Distance Moving",
    "/port-moody/": "Movers in Port Moody, BC | Local & Long-Distance Moving | Purely Canadian Movers",
    "/richmond/": "Richmond Movers | Local & Long-Distance Moving",
    "/surrey/": "Movers in Surrey, BC | Local & Long-Distance Moving",
    "/testimonials/": "Customer Reviews | Purely Canadian Movers",
    "/toronto-long-distance-movers/": "Toronto Long-Distance Movers",
    "/toronto-to-calgary-movers/": "Toronto to Calgary Moving Cost | Movers, Prices & Transit Time",
    "/toronto-to-edmonton-movers/": "Toronto to Edmonton Movers | Long-Distance Moving",
    "/toronto-to-montreal-movers/": "Toronto to Montreal Movers | Long-Distance Moving",
    "/toronto-to-vancouver-movers/": "Toronto to Vancouver Movers | Cross-Canada Moving",
    "/toronto-to-victoria-movers/": "Toronto to Victoria Movers | Long-Distance Moving",
    "/valuation-coverage-protection/": "Moving Valuation Coverage | Protection Options",
    "/vancouver-long-distance-movers/": "Vancouver Long-Distance Movers",
    "/vancouver-to-calgary-movers/": "Vancouver to Calgary Movers | Costs, Transit & Quotes",
    "/vancouver-to-toronto-movers/": "Vancouver to Toronto Movers | Cross-Canada Moving",
    "/victoria-long-distance-movers/": "Victoria Long-Distance Movers | Cross-Canada Moving",
    "/west-vancouver/": "West Vancouver Movers | Local, Condo & House Moves",
    "/white-rock/": "White Rock Movers | Local Moving Company in White Rock BC",
    "/winnipeg-to-calgary-movers/": "Winnipeg to Calgary Movers | Cost, Transit Time & Estimate",
    "/x-country/": "Cross-Country Moving Cost Guide | Canada Routes",
  };

  var META_DESCRIPTION_OVERRIDES = {
    "/canada-usa/":
      "Canada-USA movers for cross-border relocation, packing, valuation coverage, route planning, and written estimates. Since 1991, BBB Accredited, no moving brokers.",
    "/calgary-to-winnipeg-movers/":
      "Plan a Calgary to Winnipeg long-distance move with estimated costs by home size, 1,320 km route planning, 3–11 days transit guidance, packing, storage, and written quotes.",
    "/calgary-to-ottawa-movers/":
      "Plan a Calgary to Ottawa long-distance move with route-specific pricing from $2,450+, approximately 3,500 km, 7–19 days transit guidance, packing, storage, and written estimates.",
    "/corporate-moves-employee-relocation-in-coquitlam-bc/":
      "Corporate movers in Coquitlam for employee relocation, office moves, packing, storage, and long-distance support. Since 1991, BBB Accredited, no subcontractors.",
    "/coquitlam/":
      "Coquitlam movers for local and long-distance moves across BC and Canada. Family-owned since 1991, BBB Accredited, no subcontractors, packing and storage available.",
    "/cross-country-movers/":
      "Cross-country movers across Canada with packing, storage, valuation coverage, route planning, written estimates, and GCVL agent-network support. Since 1991, BBB Accredited.",
    "/local-movers-in-vancouver-bc/":
      "Vancouver local movers for condos, apartments, houses, packing, storage, and office moves. Family-owned since 1991, BBB Accredited, no subcontractors.",
    "/local-movers-surrey-bc/":
      "Surrey local movers for houses, condos, apartments, townhomes, packing, storage, and office moves. Family-owned since 1991, BBB Accredited, no subcontractors.",
    "/long-distance/":
      "Long-distance movers across Canada with direct accountability, valuation coverage, packing, storage, and GCVL agent support. Since 1991, BBB Accredited.",
    "/edmonton-to-toronto-movers/":
      "Edmonton to Toronto moving cost guide with estimated prices by home size, transit time, quote factors, packing, storage, valuation options, and direct movers.",
    "/movers-calgary-to-edmonton/":
      "Calgary to Edmonton movers with route planning, packing, storage, valuation coverage, and direct moving accountability. Since 1991, BBB Accredited.",
    "/movers-edmonton-to-calgary/":
      "Edmonton to Calgary movers with route planning, packing, storage, valuation coverage, and direct moving accountability. Since 1991, BBB Accredited.",
    "/movers-edmonton-to-toronto/":
      "Edmonton to Toronto moving cost guide with estimated prices by home size, transit time, quote factors, packing, storage, valuation options, and direct movers.",
    "/movers-vancouver-to-halifax/":
      "Vancouver to Halifax movers for coast-to-coast relocation, packing, storage, valuation coverage, and written estimates. Since 1991, BBB Accredited.",
    "/office/":
      "Office movers in Metro Vancouver for commercial moves, packing, storage, after-hours planning, and valuation coverage. Since 1991, BBB Accredited.",
    "/office-movers-in-vancouver-bc/":
      "Vancouver office movers for commercial relocation, packing, storage, equipment moves, and after-hours planning. Since 1991, BBB Accredited.",
    "/overseas/":
      "Overseas moving services from Vancouver with careful packing, planning, valuation options, and international coordination. Since 1991, BBB Accredited.",
    "/packing-service-in-coquitlam-bc/":
      "Coquitlam packing services for local and long-distance moves, fragile items, supplies, unpacking, and storage timing. Since 1991, BBB Accredited, no subcontractors.",
    "/packing/":
      "Packing services in Metro Vancouver for local and long-distance moves, fragile items, supplies, unpacking, and storage timing. Since 1991, BBB Accredited.",
    "/port-moody/":
      "Movers in Port Moody, BC for local and long-distance moves from our nearby Coquitlam base. Family-owned since 1991, with packing, storage, and trained crews.",
    "/port-coquitlam/":
      "Port Coquitlam movers for condos, houses, packing, storage, and long-distance moves. Family-owned since 1991, BBB Accredited, no subcontractors.",
    "/storage/":
      "Moving storage in Coquitlam and Metro Vancouver with packing, pickup, delivery, valuation options, and direct accountability. Since 1991, BBB Accredited.",
    "/surrey/":
      "Movers in Surrey, BC for local and long-distance moves. Family-owned since 1991, based in Coquitlam, with packing, storage, and written estimates available.",
    "/testimonials/":
      "Read Purely Canadian Movers trust signals, service areas, and review guidance before booking a Metro Vancouver or long-distance move. Since 1991, BBB Accredited.",
    "/toronto-to-calgary-movers/":
      "Toronto to Calgary moving cost guide with estimated prices by home size, transit time, quote factors, packing, storage, valuation options, and direct movers.",
    "/montreal-to-vancouver-movers/":
      "Montreal to Vancouver moving cost guide with estimated prices by home size, transit time, quote factors, packing, storage, valuation options, and direct movers.",
    "/montreal-to-edmonton-movers/":
      "Montreal to Edmonton moving cost guide with estimated prices by home size, transit time, quote factors, packing, storage, valuation options, and direct movers.",
    "/winnipeg-to-montreal-movers/":
      "Plan a Winnipeg to Montreal long-distance move with route-specific pricing from $2,400+, approximately 2,270 km, 5–13 days transit guidance, packing, storage, and written estimates.",
    "/montreal-to-winnipeg-movers/":
      "Plan a Montreal to Winnipeg long-distance move with route-specific pricing from $2,400+, approximately 2,270 km, 5–13 days transit guidance, packing, storage, and written estimates.",
    "/ottawa-to-vancouver-movers/":
      "Ottawa to Vancouver moving cost guide with estimated prices by home size, transit time, quote factors, packing, storage, valuation options, and direct movers.",
    "/ottawa-to-calgary-movers/":
      "Plan an Ottawa to Calgary long-distance move with route-specific pricing from $2,450+, approximately 3,500 km, 7–19 days transit guidance, packing, storage, and written estimates.",
    "/ottawa-to-toronto-movers/":
      "Plan an Ottawa to Toronto move with route-specific pricing from $1,900+, approximately 450 km, 2–5 days transit guidance, packing, storage, and written estimates.",
    "/toronto-to-ottawa-movers/":
      "Plan a Toronto to Ottawa move with route-specific pricing from $1,900+, approximately 450 km, 2–5 days transit guidance, packing, storage, and written estimates.",
    "/white-rock/":
      "White Rock movers for condos, houses, seniors moves, packing, storage, and long-distance moves. Family-owned since 1991, BBB Accredited, no subcontractors.",
    "/winnipeg-to-calgary-movers/":
      "Plan a Winnipeg to Calgary long-distance move with estimated costs by home size, 1,320 km route planning, 3–11 days transit guidance, packing, storage, and written quotes.",
    "/x-country/":
      "Cross-country moving cost guide for Canada routes with packing, storage, valuation coverage, and written estimate planning. Since 1991, BBB Accredited.",
  };

  var PRICING_SUMMARY_ROWS = [
    ["Vancouver to Toronto", "$2,500+", "$4,700-$6,500+", "$10,000-$15,000+", "9-22 days"],
    ["Toronto to Vancouver", "$2,500+", "$4,700-$6,500+", "$10,000-$15,000+", "9-22 days"],
    ["Vancouver to Calgary", "$1,100+", "$1,500-$2,000+", "$2,800+", "2-5 days"],
      ["Winnipeg to Calgary", "$2,300", "$3,200-$5,100", "$8,200-$12,000", "3–11 days"],
      ["Calgary to Winnipeg", "$2,300", "$3,200-$5,100", "$8,200-$12,000", "3–11 days"],
      ["Winnipeg to Edmonton", "$2,300+", "$3,200-$5,100+", "$8,200-$12,000+", "3–11 days"],
      ["Edmonton to Winnipeg", "$2,300+", "$3,200-$5,100+", "$8,200-$12,000+", "3–11 days"],
      ["Winnipeg to Montreal", "$2,400+", "$3,400-$5,500+", "$9,000-$13,000+", "5–13 days"],
      ["Montreal to Winnipeg", "$2,400+", "$3,400-$5,500+", "$9,000-$13,000+", "5–13 days"],
      ["Winnipeg to Ottawa", "$2,400+", "$3,400-$5,500+", "$9,000-$13,000+", "4–12 days"],
      ["Ottawa to Winnipeg", "$2,400+", "$3,400-$5,500+", "$9,000-$13,000+", "4–12 days"],
      ["Winnipeg to Toronto", "$2,400+", "$3,400-$5,500+", "$9,000-$13,000+", "4–12 days"],
      ["Toronto to Winnipeg", "$2,400+", "$3,400-$5,500+", "$9,000-$13,000+", "4–12 days"],
      ["Winnipeg to Vancouver", "$2,400+", "$3,400-$5,500+", "$8,900-$13,000+", "5–13 days"],
      ["Vancouver to Winnipeg", "$2,400+", "$3,400-$5,500+", "$8,900-$13,000+", "5–13 days"],
    ["Toronto to Calgary", "$2,500+", "$4,500-$7,000+", "$10,000+", "7-14 days"],
    ["Montreal to Edmonton", "$2,800+", "$5,000-$6,800+", "$10,000-$15,000+", "8-18 days"],
    ["Montreal to Vancouver", "$2,500+", "$4,700-$6,400+", "$10,000-$15,000+", "10-22 days"],
    ["Ottawa to Vancouver", "$2,500+", "$4,700-$6,500+", "$10,000-$15,000+", "11–22 days"],
    ["Victoria/Nanaimo to Toronto", "$3,000+", "$5,300-$7,000+", "$11,000-$16,000+", "10-22 days"],
  ];

  var COST_GUIDE_SERVICE_AREAS = [
    {
      title: "Greater Toronto Area and Ottawa",
      body:
        "Toronto route estimates can also be used as planning ranges for many GTA communities. Ottawa route estimates can apply to nearby Eastern Ontario and National Capital Region communities.",
      cities:
        "Mississauga, Brampton, Vaughan, Markham, Richmond Hill, Oakville, Burlington, Scarborough, Etobicoke, North York, Pickering, Ajax, Whitby, Oshawa, Hamilton, Kanata, Nepean, Orleans, Barrhaven, Gloucester, Stittsville, Gatineau.",
      links: [
        ["Toronto movers", "/toronto-long-distance-movers/"],
        ["Toronto to Calgary cost", "/toronto-to-calgary-movers/"],
        ["Ottawa movers", "/long-distance-movers-ottawa/"],
      ],
    },
    {
      title: "Vancouver and the Lower Mainland",
      body:
        "Vancouver and Lower Mainland estimates can help plan moves involving Metro Vancouver, the Fraser Valley, and nearby BC communities.",
      cities:
        "Vancouver, Burnaby, Richmond, Surrey, Coquitlam, Port Coquitlam, Port Moody, New Westminster, North Vancouver, West Vancouver, Delta, Langley, Maple Ridge, Pitt Meadows, Abbotsford, Chilliwack, White Rock, Mission.",
      links: [
        ["Vancouver movers", "/vancouver-long-distance-movers/"],
        ["Montreal to Vancouver cost", "/montreal-to-vancouver-movers/"],
        ["Coquitlam movers", "/coquitlam/"],
        ["Lower Mainland local movers", "/local/"],
      ],
    },
    {
      title: "Calgary area",
      body:
        "Calgary route estimates can also help with nearby Alberta communities where access, distance, shipment weight, and timing affect the final quote.",
      cities: "Calgary, Airdrie, Chestermere, Cochrane, Okotoks, High River, Strathmore, Canmore, Banff, Bragg Creek, Rocky View County.",
      links: [
        ["Calgary movers", "/calgary-long-distance-movers/"],
        ["Calgary to Winnipeg cost", "/calgary-to-winnipeg-movers/"],
        ["Winnipeg to Calgary cost", "/winnipeg-to-calgary-movers/"],
      ],
    },
    {
      title: "Winnipeg and southern Manitoba",
      body:
        "Winnipeg route estimates can help plan Prairie moves involving Manitoba and Alberta, with final pricing confirmed after inventory, access, packing, storage, and timing details are reviewed.",
      cities: "Winnipeg, Brandon, Portage la Prairie, Steinbach, Selkirk, Winkler, Morden, Headingley, East St. Paul, West St. Paul, St. Norbert, St. Vital.",
      links: [
        ["Winnipeg to Calgary cost", "/winnipeg-to-calgary-movers/"],
        ["Calgary to Winnipeg cost", "/calgary-to-winnipeg-movers/"],
        ["Long-distance moving", "/long-distance/"],
      ],
    },
    {
      title: "Edmonton area",
      body:
        "Edmonton route estimates can be used as starting ranges for surrounding communities, with final pricing confirmed after inventory and access details are reviewed.",
      cities: "Edmonton, St. Albert, Sherwood Park, Spruce Grove, Stony Plain, Leduc, Beaumont, Fort Saskatchewan, Morinville, Devon, Nisku, Sturgeon County.",
      links: [["Edmonton movers", "/edmonton-long-distance-movers/"]],
    },
  ];

  var TRUST_PROOF_BLOCKS = {
    "/vancouver-to-edmonton-movers/": {
      title: "A direct Vancouver to Edmonton mover — not a broker",
      intro: "Your Vancouver to Edmonton move is coordinated by Purely Canadian Movers with clear documentation and one accountable team from pickup through delivery.",
      proof: [
        ["Family-owned since 1991", "A long-established mover serving Vancouver, Edmonton, and cross-Canada routes."],
        ["No brokers or random subcontractors", "We do not sell your move to an unknown third party or add broker-style handoffs."],
        ["Written estimates and protection", "Compare inventory-based pricing, valuation coverage options, and service details before booking."],
      ],
      links: [["Vancouver movers", "/vancouver-long-distance-movers/"], ["Edmonton movers", "/edmonton-long-distance-movers/"], ["Get a written estimate", "/contact/"]],
    },
  };

  var ROUTE_COST_BLOCKS = {
    "/ottawa-to-toronto-movers/": {
      aria: "Ottawa to Toronto moving cost estimates",
      eyebrow: "OTTAWA TO TORONTO MOVING COST",
      title: "How much does it cost to move from Ottawa to Toronto?",
      intro: "This Ottawa to Toronto route is approximately <strong>450 km</strong>. Planning figures start at <strong>$1,900+</strong> for a studio and vary by home size, inventory, access, packing, storage, timing, and requested services. Typical transit is <strong>2–5 days</strong>.",
      note: "These estimated moving costs include in-home pickup and delivery, fuel surcharge, Declared Value Protection, and zero deductible. Prices are planning estimates in CAD, not guaranteed quotes. An Ottawa to Toronto written estimate requires inventory details, pickup and delivery addresses, access conditions, packing needs, storage timing, protection choices, and service dates.",
      links: [["Full cost guide", "/long-distance-moving-cost-canada/"], ["Ottawa movers", "/long-distance-movers-ottawa/"], ["Toronto movers", "/toronto-long-distance-movers/"], ["Get a written estimate", "/contact/"]],
      rows: [["Studio", "$1,900+", "Best for a studio or small shipment", "2–5 days"], ["1 Bedroom", "$2,500+", "Depends on inventory, access, and requested services", "2–5 days"], ["2 Bedroom", "$4,000+", "Common planning range for an apartment or condo move", "2–5 days"], ["3 Bedroom", "$6,300+", "Larger household shipment with more labour and space", "2–5 days"], ["4+ Bedroom", "$9,300+", "Final estimate depends on inventory, access, and services", "2–5 days"]],
    },
    "/toronto-to-ottawa-movers/": {
      aria: "Toronto to Ottawa moving cost estimates",
      eyebrow: "TORONTO TO OTTAWA MOVING COST",
      title: "How much does it cost to move from Toronto to Ottawa?",
      intro: "This Toronto to Ottawa route is approximately <strong>450 km</strong>. Planning figures start at <strong>$1,900+</strong> for a studio and vary by home size, inventory, access, packing, storage, timing, and requested services. Typical transit is <strong>2–5 days</strong>.",
      note: "These estimated moving costs include in-home pickup and delivery, fuel surcharge, Declared Value Protection, and zero deductible. Prices are planning estimates in CAD, not guaranteed quotes. A Toronto to Ottawa written estimate requires inventory details, pickup and delivery addresses, access conditions, packing needs, storage timing, protection choices, and service dates.",
      links: [["Full cost guide", "/long-distance-moving-cost-canada/"], ["Toronto movers", "/toronto-long-distance-movers/"], ["Ottawa movers", "/long-distance-movers-ottawa/"], ["Get a written estimate", "/contact/"]],
      rows: [["Studio", "$1,900+", "Best for a studio or small shipment", "2–5 days"], ["1 Bedroom", "$2,500+", "Depends on inventory, access, and requested services", "2–5 days"], ["2 Bedroom", "$4,000+", "Common planning range for an apartment or condo move", "2–5 days"], ["3 Bedroom", "$6,300+", "Larger household shipment with more labour and space", "2–5 days"], ["4+ Bedroom", "$9,300+", "Final estimate depends on inventory, access, and services", "2–5 days"]],
    },
    "/toronto-to-montreal-movers/": {
    aria: "Toronto to Montreal moving cost estimates",
    eyebrow: "TORONTO TO MONTREAL MOVING COST",
    title: "How much does it cost to move from Toronto to Montreal?",
    intro: "This Toronto to Montreal route is approximately <strong>540 km</strong>. Planning figures start at <strong>$2,000+</strong> for a studio and vary by home size, inventory, access, packing, storage, timing, and requested services. Typical transit is <strong>2–5 days</strong>.",
    note: "Prices are planning estimates in CAD, not guaranteed final long-distance pricing. Estimated moving costs include route planning and Declared Value Protection options; a written estimate requires inventory details, pickup and delivery addresses, access conditions, packing needs, storage timing, protection choices, and service dates.",
    links: [["Full cost guide", "/long-distance-moving-cost-canada/"], ["Toronto movers", "/toronto-long-distance-movers/"], ["Montreal movers", "/long-distance-movers-montreal/"], ["Get a written estimate", "/contact/"]],
    rows: [["Studio", "$2,000+", "Best for a studio or small shipment", "2–5 days"], ["1-bedroom", "$2,700+", "Depends on inventory, access, and requested services", "2–5 days"], ["2-bedroom", "$4,300+", "Common planning figure for an apartment or condo move", "2–5 days"], ["3-bedroom", "$6,800+", "Larger household shipment with more labour and space", "2–5 days"], ["4+ bedroom", "$10,000+", "Final estimate depends on inventory, access, and services", "2–5 days"]],
  },
  "/montreal-to-toronto-movers/": {
    aria: "Montreal to Toronto moving cost estimates",
    eyebrow: "MONTREAL TO TORONTO MOVING COST",
    title: "How much does it cost to move from Montreal to Toronto?",
    intro: "This Montreal to Toronto route is approximately <strong>540 km</strong>. Planning figures start at <strong>$2,000+</strong> for a studio and vary by home size, inventory, access, packing, storage, timing, and requested services. Typical transit is <strong>2–5 days</strong>.",
    note: "Prices are planning estimates in CAD, not guaranteed final long-distance pricing. Estimated moving costs include route planning and Declared Value Protection options; a written estimate requires inventory details, pickup and delivery addresses, access conditions, packing needs, storage timing, protection choices, and service dates.",
    links: [["Full cost guide", "/long-distance-moving-cost-canada/"], ["Montreal movers", "/long-distance-movers-montreal/"], ["Toronto movers", "/toronto-long-distance-movers/"], ["Get a written estimate", "/contact/"]],
    rows: [["Studio", "$2,000+", "Best for a studio or small shipment", "2–5 days"], ["1-bedroom", "$2,700+", "Depends on inventory, access, and requested services", "2–5 days"], ["2-bedroom", "$4,300+", "Common planning figure for an apartment or condo move", "2–5 days"], ["3-bedroom", "$6,800+", "Larger household shipment with more labour and space", "2–5 days"], ["4+ bedroom", "$10,000+", "Final estimate depends on inventory, access, and services", "2–5 days"]],
  },

    "/ottawa-to-victoria-movers/": {
      aria: "Ottawa to Victoria moving cost estimates",
      eyebrow: "OTTAWA TO VICTORIA MOVING COST",
      title: "How much does it cost to move from Ottawa to Victoria?",
      intro: "An Ottawa to Victoria move typically ranges from about <strong>$2,800+</strong> for a small shipment to <strong>$15,300+</strong> for a larger home. Many 1–2 bedroom moves are estimated around <strong>$4,000–$6,400+</strong>, depending on shipment weight or volume, access, packing, storage, ferry logistics, season, and requested services.",
      note: "These estimated moving costs include in-home pickup and delivery, fuel surcharge, Declared Value Protection, and zero deductible. Then: Prices are planning estimates in CAD, not guaranteed long-distance quotes. A written estimate requires inventory details, pickup and delivery addresses, access conditions, ferry logistics, packing needs, storage timing, protection choices, and service dates.",
      links: [["Full cost guide", "/long-distance-moving-cost-canada/"], ["Ottawa long-distance movers", "/long-distance-movers-ottawa/"], ["Victoria long-distance movers", "/victoria-long-distance-movers/"], ["Get a written estimate", "/contact/"]],
      rows: [["Studio / small shipment", "$2,800+", "Best for limited furniture or a partial shipment", "10–22 days"], ["1-bedroom", "$4,000+", "Depends on inventory weight or volume, access, and packing", "10–22 days"], ["2-bedroom", "$6,400+", "Common planning range for an apartment or condo move", "10–22 days"], ["3-bedroom", "$10,200+", "Larger household shipment with more labour and space", "10–22 days"], ["4+ bedroom", "$15,300+", "Final estimate depends on inventory, access, and services", "10–22 days"]],
    },
    "/vancouver-to-edmonton-movers/": {
      aria: "Vancouver to Edmonton moving cost estimates",
      eyebrow: "Vancouver to Edmonton moving cost",
      title: "How much does it cost to move from Vancouver to Edmonton?",
      intro: "A Vancouver to Edmonton move typically ranges from about <strong>$2,200+</strong> for a small shipment to <strong>$11,800+</strong> for a larger home. Many 1–2 bedroom moves are estimated around <strong>$3,100–$5,000+</strong>, depending on weight or volume, access, packing, storage, season, and valuation coverage.",
      note: "These estimated moving costs include in-home pickup and delivery, fuel surcharge, Declared Value Protection, and zero deductible. Prices are planning ranges in CAD, not guaranteed quotes. A written estimate requires inventory details, pickup and delivery addresses, access conditions, packing needs, storage timing, and service dates.",
      links: [["Full cost guide", "/long-distance-moving-cost-canada/"], ["Vancouver movers", "/vancouver-long-distance-movers/"], ["Edmonton movers", "/edmonton-long-distance-movers/"], ["Get a written estimate", "/contact/"]],
      rows: [["Studio or small shipment", "$2,200+", "Best for limited furniture or a partial shipment", "4–13 days"], ["1-bedroom", "$3,100+", "Depends on inventory weight or volume, access, and packing", "4–13 days"], ["2-bedroom", "$5,000+", "Common planning range for apartment or condo moves", "4–13 days"], ["3-bedroom", "$7,900+", "Larger household shipment with more labour and space", "4–13 days"], ["4+ bedroom", "$11,800+", "Final quote depends heavily on inventory and services", "4–13 days"]],
    },
    "/edmonton-to-vancouver-movers/": {
      aria: "Edmonton to Vancouver moving cost estimates",
      eyebrow: "Edmonton to Vancouver moving cost",
      title: "How much does it cost to move from Edmonton to Vancouver?",
      intro: "An Edmonton to Vancouver move typically ranges from about <strong>$2,200+</strong> for a small shipment to <strong>$11,800+</strong> for a larger home. Many 1–2 bedroom moves are estimated around <strong>$3,100–$5,000+</strong>, depending on weight or volume, access, packing, storage, season, and valuation coverage.",
      note: "These estimated moving costs include in-home pickup and delivery, fuel surcharge, Declared Value Protection, and zero deductible. Prices are planning ranges in CAD, not guaranteed quotes. A written estimate requires inventory details, pickup and delivery addresses, access conditions, packing needs, storage timing, and service dates.",
      links: [["Full cost guide", "/long-distance-moving-cost-canada/"], ["Edmonton movers", "/edmonton-long-distance-movers/"], ["Vancouver movers", "/vancouver-long-distance-movers/"], ["Get a written estimate", "/contact/"]],
      rows: [["Studio or small shipment", "$2,200+", "Best for limited furniture or a partial shipment", "4–13 days"], ["1-bedroom", "$3,100+", "Depends on inventory weight or volume, access, and packing", "4–13 days"], ["2-bedroom", "$5,000+", "Common planning range for apartment or condo moves", "4–13 days"], ["3-bedroom", "$7,900+", "Larger household shipment with more labour and space", "4–13 days"], ["4+ bedroom", "$11,800+", "Final quote depends heavily on inventory and services", "4–13 days"]],
    },
    "/movers-edmonton-to-toronto/": {
      aria: "Edmonton to Toronto moving cost estimates",
      eyebrow: "Edmonton to Toronto moving cost",
      h1: "Edmonton to Toronto Moving Cost, Prices & Transit Time",
      title: "How much does it cost to move from Edmonton to Toronto?",
      intro:
        "An Edmonton to Toronto move typically ranges from about <strong>$2,500</strong> for a small shipment to <strong>$10,000+</strong> for a larger home. Many 1-2 bedroom moves are estimated around <strong>$4,500-$7,000</strong>, depending on weight or volume, access, packing, storage, season, and valuation coverage.",
      note:
        "Prices are planning ranges in CAD, not guaranteed quotes. Edmonton to Toronto pricing depends on inventory weight or volume, pickup and delivery access, stairs, elevators, packing, storage timing, specialty items, and service dates.",
      links: [
        ["Full cost guide", "/long-distance-moving-cost-canada/"],
        ["Edmonton movers", "/edmonton-long-distance-movers/"],
        ["Toronto movers", "/toronto-long-distance-movers/"],
        ["Get a written estimate", "/contact/"],
      ],
      rows: [
        ["Studio or small shipment", "$2,500+", "Best for limited furniture or a partial shipment", "7-16 days"],
        ["1-bedroom", "$4,500-$5,500+", "Depends on inventory weight or volume, access, and packing", "7-16 days"],
        ["2-bedroom", "$6,000-$7,000+", "Common planning range for apartment or condo moves", "7-16 days"],
        ["3-bedroom", "$10,000+", "Larger household shipment with more labour and space", "7-16 days"],
        ["4+ bedroom", "$12,000-$15,000+", "Final quote depends heavily on inventory and services", "7-16 days"],
      ],
    },
    "/edmonton-to-toronto-movers/": {
      aria: "Edmonton to Toronto moving cost estimates",
      eyebrow: "Edmonton to Toronto moving cost",
      h1: "Edmonton to Toronto Moving Cost, Prices & Transit Time",
      title: "How much does it cost to move from Edmonton to Toronto?",
      intro:
        "An Edmonton to Toronto move typically ranges from about <strong>$2,450</strong> for a small shipment to <strong>$9,600+</strong> for a larger home. Many 1-2 bedroom moves are estimated around <strong>$3,800-$6,400</strong>, depending on weight or volume, access, packing, storage, season, and valuation coverage.",
      note:
        "Prices are planning ranges in CAD, not guaranteed quotes. Edmonton to Toronto pricing depends on inventory weight or volume, pickup and delivery access, stairs, elevators, packing, storage timing, specialty items, and service dates.",
      links: [
        ["Full cost guide", "/long-distance-moving-cost-canada/"],
        ["Edmonton movers", "/edmonton-long-distance-movers/"],
        ["Toronto movers", "/toronto-long-distance-movers/"],
        ["Get a written estimate", "/contact/"],
      ],
      rows: [
        ["Studio or small shipment", "$2,450+", "Best for limited furniture or a partial shipment", "7-16 days"],
        ["1-bedroom", "$3,800+", "Depends on inventory weight or volume, access, and packing", "7-16 days"],
        ["2-bedroom", "$6,400+", "Common planning range for apartment or condo moves", "7-16 days"],
        ["3-bedroom", "$9,600+", "Larger household shipment with more labour and space", "7-16 days"],
        ["4+ bedroom", "$14,300+", "Final quote depends heavily on inventory and services", "7-16 days"],
      ],
    },
    "/calgary-to-toronto-movers/": {
      aria: "Calgary to Toronto moving cost estimates",
      eyebrow: "CALGARY TO TORONTO MOVING COST",
      h1: "Calgary to Toronto Moving Cost, Prices & Transit Time",
      title: "How much does it cost to move from Calgary to Toronto?",
      intro:
        "A Calgary to Toronto move typically ranges from about <strong>$2,450+</strong> for a small shipment to <strong>$14,300+</strong> for a larger home. Many 1-2 bedroom moves are estimated around <strong>$3,800-$6,400+</strong>, depending on weight or volume, access, packing, storage, season, and valuation coverage.",
      note:
        "Prices are planning ranges in CAD, not guaranteed quotes. A written estimate requires inventory details, pickup and delivery addresses, access conditions, packing needs, storage timing, and service dates.",
      links: [
        ["Full cost guide", "/long-distance-moving-cost-canada/"],
        ["Calgary movers", "/calgary-long-distance-movers/"],
        ["Toronto movers", "/toronto-long-distance-movers/"],
        ["Get a written estimate", "/contact/"],
      ],
      rows: [
        ["Studio or small shipment", "$2,450+", "Best for limited furniture or a partial shipment", "7–19 days"],
        ["1-bedroom", "$3,800+", "Depends on inventory weight or volume, access, and packing", "7–19 days"],
        ["2-bedroom", "$6,400+", "Common planning range for apartment or condo moves", "7–19 days"],
        ["3-bedroom", "$9,600+", "Larger household shipment with more labour and space", "7–19 days"],
        ["4+ bedroom", "$14,300+", "Final quote depends heavily on inventory and services", "7–19 days"],
      ],
    },
    "/victoria-to-montreal-movers/": {
      aria: "Victoria to Montreal moving cost estimates",
      eyebrow: "VICTORIA TO MONTREAL MOVING COST",
      h1: "Victoria to Montreal Moving Cost, Prices & Transit Time",
      title: "How much does it cost to move from Victoria to Montreal?",
      intro:
        "A Victoria to Montreal move typically ranges from about <strong>$2,800+</strong> for a small shipment to <strong>$15,300+</strong> for a larger home. Many 1-2 bedroom moves are estimated around <strong>$4,000-$6,400+</strong>, depending on weight or volume, access, packing, storage, season, and valuation coverage.",
      note:
        "Prices are planning ranges in CAD, not guaranteed quotes. A written estimate requires inventory details, pickup and delivery addresses, access conditions, packing needs, storage timing, and service dates.",
      links: [
        ["Full cost guide", "/long-distance-moving-cost-canada/"],
        ["Victoria movers", "/victoria-long-distance-movers/"],
        ["Montreal movers", "/montreal-long-distance-movers/"],
        ["Get a written estimate", "/contact/"],
      ],
      rows: [
        ["Studio / Bachelor", "$2,800+", "Best for a small shipment or limited furniture", "10–22 days"],
        ["1-Bedroom", "$4,000+", "Depends on inventory weight or volume, access, and packing", "10–22 days"],
        ["2-Bedroom", "$6,400+", "Common planning range for apartment or condo moves", "10–22 days"],
        ["3-Bedroom", "$10,200+", "Larger household shipment with more labour and space", "10–22 days"],
        ["4+ Bedroom", "$15,300+", "Final quote depends heavily on inventory and services", "10–22 days"],
      ],
    },
    "/montreal-to-victoria-movers/": {
      aria: "Montreal to Victoria moving cost estimates",
      eyebrow: "Montreal to Victoria moving cost",
      h1: "Montreal to Victoria Moving Cost, Prices & Transit Time",
      title: "How much does it cost to move from Montreal to Victoria?",
      intro:
        "A Montreal to Victoria move typically ranges from about <strong>$2,800+</strong> for a small shipment to <strong>$15,300+</strong> for a larger home. Many 1-2 bedroom moves are estimated around <strong>$4,000-$6,400+</strong>, depending on weight or volume, access, packing, storage, season, and valuation coverage.",
      note:
        "Prices are planning ranges in CAD, not guaranteed quotes. A written estimate requires inventory details, pickup and delivery addresses, access conditions, packing needs, storage timing, and service dates.",
      links: [
        ["Full cost guide", "/long-distance-moving-cost-canada/"],
        ["Montreal movers", "/montreal-long-distance-movers/"],
        ["Victoria movers", "/victoria-long-distance-movers/"],
        ["Get a written estimate", "/contact/"],
      ],
      rows: [
        ["Studio / Bachelor", "$2,800+", "Best for a small shipment or limited furniture", "10–22 days"],
        ["1-Bedroom", "$4,000+", "Depends on inventory weight or volume, access, and packing", "10–22 days"],
        ["2-Bedroom", "$6,400+", "Common planning range for apartment or condo moves", "10–22 days"],
        ["3-Bedroom", "$10,200+", "Larger household shipment with more labour and space", "10–22 days"],
        ["4+ Bedroom", "$15,300+", "Final quote depends heavily on inventory and services", "10–22 days"],
      ],
    },
    "/toronto-to-edmonton-movers/": {
      aria: "Toronto to Edmonton moving cost estimates",
      eyebrow: "TORONTO TO EDMONTON MOVING COST",
      h1: "Toronto to Edmonton Moving Cost, Prices & Transit Time",
      title: "How much does it cost to move from Toronto to Edmonton?",
      intro:
        "A Toronto to Edmonton move typically ranges from about <strong>$2,450</strong> for a small shipment to <strong>$9,600+</strong> for a larger home. Many 1-2 bedroom moves are estimated around <strong>$3,800-$6,400</strong>, depending on weight or volume, access, packing, storage, season, and valuation coverage.",
      note:
        "Prices are planning ranges in CAD, not guaranteed quotes. Toronto to Edmonton pricing depends on inventory weight or volume, pickup and delivery access, stairs, elevators, packing, storage timing, specialty items, and service dates.",
      links: [
        ["Full cost guide", "/long-distance-moving-cost-canada/"],
        ["Toronto movers", "/toronto-long-distance-movers/"],
        ["Edmonton movers", "/edmonton-long-distance-movers/"],
        ["Get a written estimate", "/contact/"],
      ],
      rows: [
        ["Studio or small shipment", "$2,450+", "Best for limited furniture or a partial shipment", "7-16 days"],
        ["1-bedroom", "$3,800+", "Depends on inventory weight or volume, access, and packing", "7-16 days"],
        ["2-bedroom", "$6,400+", "Common planning range for apartment or condo moves", "7-16 days"],
        ["3-bedroom", "$9,600+", "Larger household shipment with more labour and space", "7-16 days"],
        ["4+ bedroom", "$14,300+", "Final quote depends heavily on inventory and services", "7-16 days"],
      ],
    },
    "/toronto-to-calgary-movers/": {
      aria: "Toronto to Calgary moving cost estimates",
      eyebrow: "Toronto to Calgary moving cost",
      h1: "Toronto to Calgary Moving Cost, Prices & Transit Time",
      title: "How much does it cost to move from Toronto to Calgary?",
      intro:
        "A Toronto to Calgary move typically ranges from about <strong>$2,450+</strong> for a small shipment to <strong>$14,300+</strong> for a larger home. Many 1-2 bedroom moves are estimated around <strong>$3,800-$6,400+</strong>, depending on weight or volume, access, packing, storage, season, and valuation coverage.",
      note:
        "Prices are planning ranges in CAD, not guaranteed quotes. A written estimate requires inventory details, pickup and delivery addresses, access conditions, packing needs, storage timing, and service dates.",
      links: [
        ["Full cost guide", "/long-distance-moving-cost-canada/"],
        ["Toronto movers", "/toronto-long-distance-movers/"],
        ["Calgary movers", "/calgary-long-distance-movers/"],
        ["Get a written estimate", "/contact/"],
      ],
      rows: [
        ["Studio or small shipment", "$2,450+", "Best for limited furniture or a partial shipment", "7–19 days"],
        ["1-bedroom", "$3,800+", "Depends on inventory weight or volume, access, and packing", "7–19 days"],
        ["2-bedroom", "$6,400+", "Common planning range for apartment or condo moves", "7–19 days"],
        ["3-bedroom", "$9,600+", "Larger household shipment with more labour and space", "7–19 days"],
        ["4+ bedroom", "$14,300+", "Final quote depends heavily on inventory and services", "7–19 days"],
      ],
    },
    "/winnipeg-to-calgary-movers/": {
      aria: "Winnipeg to Calgary moving cost estimates",
      eyebrow: "Winnipeg to Calgary moving cost",
      h1: "Winnipeg to Calgary Moving Cost, Distance & Transit Time",
      title: "How much does it cost to move from Winnipeg to Calgary?",
      intro:
        "A Winnipeg to Calgary move is approximately <strong>1,320 km</strong> by road. Planning figures start at <strong>$2,300+</strong> for a studio, <strong>$3,200+</strong> for a 1-bedroom, <strong>$5,100+</strong> for a 2-bedroom, <strong>$8,200+</strong> for a 3-bedroom, and <strong>$12,000+</strong> for a 4+ bedroom home, depending on weight or volume, access, packing, storage, season, and Declared Value Protection.",
      note:
        "Prices are planning ranges in CAD, not guaranteed quotes. Winnipeg to Calgary pricing depends on inventory weight or volume, pickup and delivery access, stairs, elevators, packing, storage timing, specialty items, and service dates. Typical transit planning is about 3–11 days.",
      links: [
        ["Full cost guide", "/long-distance-moving-cost-canada/"],
        ["Calgary movers", "/calgary-long-distance-movers/"],
        ["Long-distance moving", "/long-distance/"],
        ["Get a written estimate", "/contact/"],
      ],
      rows: [
        ["Studio", "$2,300+", "Best for limited furniture or a partial shipment", "3–11 days"],
        ["1-bedroom", "$3,200+", "Depends on inventory weight or volume, access, and packing", "3–11 days"],
        ["2-bedroom", "$5,100+", "Common planning figure for apartment or condo moves", "3–11 days"],
        ["3-bedroom", "$8,200+", "Larger household shipment with more labour and space", "3–11 days"],
        ["4+ bedroom", "$12,000+", "Final quote depends heavily on inventory and services", "3–11 days"],
      ],
    },
    "/calgary-to-winnipeg-movers/": {
      aria: "Calgary to Winnipeg moving cost estimates",
      eyebrow: "Calgary to Winnipeg moving cost",
      h1: "Calgary to Winnipeg Moving Cost, Distance & Transit Time",
      title: "How much does it cost to move from Calgary to Winnipeg?",
      intro:
        "A Calgary to Winnipeg move is approximately <strong>1,320 km</strong> by road. Planning figures start at <strong>$2,300+</strong> for a studio, <strong>$3,200+</strong> for a 1-bedroom, <strong>$5,100+</strong> for a 2-bedroom, <strong>$8,200+</strong> for a 3-bedroom, and <strong>$12,000+</strong> for a 4+ bedroom home, depending on weight or volume, access, packing, storage, season, and Declared Value Protection.",
      note:
        "Prices are planning ranges in CAD, not guaranteed quotes. Calgary to Winnipeg pricing depends on inventory weight or volume, pickup and delivery access, stairs, elevators, packing, storage timing, specialty items, and service dates. Typical transit planning is about 3–11 days.",
      links: [
        ["Full cost guide", "/long-distance-moving-cost-canada/"],
        ["Calgary movers", "/calgary-long-distance-movers/"],
        ["Long-distance moving", "/long-distance/"],
        ["Get a written estimate", "/contact/"],
      ],
      rows: [
        ["Studio", "$2,300+", "Best for limited furniture or a partial shipment", "3–11 days"],
        ["1-bedroom", "$3,200+", "Depends on inventory weight or volume, access, and packing", "3–11 days"],
        ["2-bedroom", "$5,100+", "Common planning figure for apartment or condo moves", "3–11 days"],
        ["3-bedroom", "$8,200+", "Larger household shipment with more labour and space", "3–11 days"],
        ["4+ bedroom", "$12,000+", "Final quote depends heavily on inventory and services", "3–11 days"],
      ],
    },
    "/montreal-to-vancouver-movers/": {
      aria: "Montreal to Vancouver moving cost estimates",
      eyebrow: "Montreal to Vancouver moving cost",
      h1: "Montreal to Vancouver Moving Cost, Prices & Transit Time",
      title: "How much does it cost to move from Montreal to Vancouver?",
      intro:
        "A Montreal to Vancouver move typically ranges from about <strong>$2,450</strong> for a small shipment to <strong>$14,300+</strong> for a larger home. Many 1-2 bedroom moves are estimated around <strong>$4,500-$6,400</strong>, depending on weight or volume, access, packing, storage, season, and valuation coverage.",
      note:
        "Prices are planning ranges in CAD, not guaranteed quotes. Montreal to Vancouver pricing depends on inventory weight or volume, pickup and delivery access, stairs, elevators, packing, storage timing, specialty items, and service dates.",
      links: [
        ["Full cost guide", "/long-distance-moving-cost-canada/"],
        ["Montreal movers", "/long-distance-movers-montreal/"],
        ["Vancouver movers", "/vancouver-long-distance-movers/"],
        ["Get a written estimate", "/contact/"],
      ],
      rows: [
        ["Studio or small shipment", "$2,450+", "Best for limited furniture or a partial shipment", "10-22 days"],
        ["1-bedroom", "$4,500+", "Depends on inventory weight or volume, access, and packing", "10-22 days"],
        ["2-bedroom", "$6,400+", "Common planning range for apartment or condo moves", "10-22 days"],
        ["3-bedroom", "$9,600+", "Larger household shipment with more labour and space", "10-22 days"],
        ["4+ bedroom", "$14,300+", "Final quote depends heavily on inventory and services", "10-22 days"],
      ],
    },
    "/montreal-to-edmonton-movers/": {
      aria: "Montreal to Edmonton moving cost estimates",
      eyebrow: "Montreal to Edmonton moving cost",
      h1: "Montreal to Edmonton Moving Cost, Prices & Transit Time",
      title: "How much does it cost to move from Montreal to Edmonton?",
      intro:
        "A Montreal to Edmonton move typically ranges from about <strong>$2,450+</strong> for a studio to <strong>$14,300+</strong> for a 4+ bedroom home, depending on weight or volume, access, packing, storage, season, and valuation coverage.",
      note:
        "These estimated moving costs include in-home pickup and delivery, fuel surcharge, Declared Value Protection, and zero deductible. Prices are planning ranges in CAD, not guaranteed quotes. Montreal to Edmonton pricing depends on inventory weight or volume, pickup and delivery access, stairs, elevators, packing, storage timing, specialty items, and service dates.",
      links: [
        ["Full cost guide", "/long-distance-moving-cost-canada/"],
        ["Montreal movers", "/long-distance-movers-montreal/"],
        ["Edmonton movers", "/edmonton-long-distance-movers/"],
        ["Get a written estimate", "/contact/"],
      ],
      rows: [
        ["Studio", "$2,450+", "Best for limited furniture or a partial shipment", "7–19 days"],
        ["1-bedroom", "$4,500+", "Depends on inventory weight or volume, access, and packing", "7–19 days"],
        ["2-bedroom", "$6,300+", "Common planning range for apartment or condo moves", "7–19 days"],
        ["3-bedroom", "$9,600+", "Larger household shipment with more labour and space", "7–19 days"],
        ["4+ bedroom", "$14,300+", "Final quote depends heavily on inventory and services", "7–19 days"],
      ],
    },
    "/edmonton-to-montreal-movers/": {
      aria: "Edmonton to Montreal moving cost estimates",
      eyebrow: "Edmonton to Montreal moving cost",
      h1: "Edmonton to Montreal Moving Cost, Prices & Transit Time",
      title: "How much does it cost to move from Edmonton to Montreal?",
      intro:
        "An Edmonton to Montreal move typically ranges from about <strong>$2,450+</strong> for a studio to <strong>$14,300+</strong> for a 4+ bedroom home, depending on weight or volume, access, packing, storage, season, and valuation coverage.",
      note:
        "These estimated moving costs include in-home pickup and delivery, fuel surcharge, Declared Value Protection, and zero deductible. Prices are planning ranges in CAD, not guaranteed quotes. Edmonton to Montreal pricing depends on inventory weight or volume, pickup and delivery access, stairs, elevators, packing, storage timing, specialty items, and service dates.",
      links: [
        ["Full cost guide", "/long-distance-moving-cost-canada/"],
        ["Edmonton movers", "/edmonton-long-distance-movers/"],
        ["Montreal movers", "/long-distance-movers-montreal/"],
        ["Get a written estimate", "/contact/"],
      ],
      rows: [
        ["Studio", "$2,450+", "Best for limited furniture or a partial shipment", "7–19 days"],
        ["1-bedroom", "$4,500+", "Depends on inventory weight or volume, access, and packing", "7–19 days"],
        ["2-bedroom", "$6,300+", "Common planning range for apartment or condo moves", "7–19 days"],
        ["3-bedroom", "$9,600+", "Larger household shipment with more labour and space", "7–19 days"],
        ["4+ bedroom", "$14,300+", "Final quote depends heavily on inventory and services", "7–19 days"],
      ],
    },
    "/ottawa-to-vancouver-movers/": {
      aria: "Ottawa to Vancouver moving cost estimates",
      eyebrow: "Ottawa to Vancouver moving cost",
      h1: "Ottawa to Vancouver Moving Cost, Prices & Transit Time",
      title: "How much does it cost to move from Ottawa to Vancouver?",
      intro:
        "An Ottawa to Vancouver move typically ranges from <strong>$2,450+</strong> for a studio or small shipment to <strong>$14,300+</strong> for a 4+ bedroom home. Many 1-2 bedroom moves are estimated around <strong>$4,500-$6,100+</strong>, depending on weight or volume, access, packing, storage, season, and valuation coverage.",
      note:
        "Prices are planning ranges in CAD, not guaranteed quotes. Ottawa to Vancouver pricing depends on inventory weight or volume, pickup and delivery access, stairs, elevators, packing, storage timing, specialty items, and service dates.",
      links: [
        ["Full cost guide", "/long-distance-moving-cost-canada/"],
        ["Ottawa movers", "/long-distance-movers-ottawa/"],
        ["Vancouver movers", "/vancouver-long-distance-movers/"],
        ["Get a written estimate", "/contact/"],
      ],
      rows: [
        ["Studio or small shipment", "$2,450+", "Best for limited furniture or a partial shipment", "11–22 days"],
        ["1-bedroom", "$4,500+", "Depends on inventory weight or volume, access, and packing", "11–22 days"],
        ["2-bedroom", "$6,100+", "Common planning range for apartment or condo moves", "11–22 days"],
        ["3-bedroom", "$9,600+", "Larger household shipment with more labour and space", "11–22 days"],
        ["4+ bedroom", "$14,300+", "Final quote depends heavily on inventory and services", "11–22 days"],
      ],
    },
  };

  var LOCAL_SEO_BLOCKS = {
    "/maple-ridge/": {
      title: "Maple Ridge movers for local and long-distance moves",
      intro:
        "Purely Canadian Movers helps Maple Ridge families and businesses move within the Lower Mainland, across BC, and across Canada. The page now gives Google and customers clearer Maple Ridge intent, nearby service links, and quote-focused answers.",
      highlights: [
        ["Local move scenarios", "Apartments, townhomes, detached homes, seniors moves, furniture moves, and storage-assisted moves in Maple Ridge."],
        ["Nearby areas", "Pitt Meadows, Port Coquitlam, Coquitlam, Langley, Mission, and the rest of Metro Vancouver."],
        ["Trust proof", "Family-owned since 1991, BBB Accredited, no subcontractors, valuation coverage options, and Great Canadian Van Lines agent support."],
      ],
      links: [
        ["Local Moving", "/local/"],
        ["Pitt Meadows Movers", "/pitt-meadows/"],
        ["Port Coquitlam Movers", "/port-coquitlam/"],
        ["Coquitlam Movers", "/coquitlam-bc/"],
        ["Langley Movers", "/local-movers-langley-bc/"],
        ["Long-Distance Moving", "/long-distance/"],
      ],
      faqs: [
        ["Do you move homes within Maple Ridge?", "Yes. Purely Canadian Movers handles local Maple Ridge moves for apartments, condos, townhomes, detached homes, seniors moves, and furniture-only moves."],
        ["Do you serve Pitt Meadows and nearby communities?", "Yes. We serve Maple Ridge, Pitt Meadows, Port Coquitlam, Coquitlam, Langley, Mission, and surrounding Lower Mainland communities."],
        ["How much do Maple Ridge movers cost?", "Local moving cost depends on crew size, truck time, access, stairs, elevators, packing, storage, and the amount being moved. A written estimate is the best way to price the move accurately."],
        ["Do you use subcontractors for Maple Ridge moves?", "No. Purely Canadian Movers focuses on direct accountability and does not subcontract moves."],
      ],
    },
    "/local-movers-in-coquitlam-bc/": {
      title: "Local movers in Coquitlam with direct accountability",
      intro:
        "Coquitlam is a core service area for Purely Canadian Movers. This page reinforces the local moving cluster for Coquitlam, Port Coquitlam, Port Moody, Burnaby, New Westminster, and nearby Metro Vancouver communities with clearer cost, access, and direct-mover proof.",
      highlights: [
        ["Coquitlam move types", "Apartment moves, condo moves, detached homes, seniors moves, furniture moves, packing help, and short-notice local relocations."],
        ["Access planning", "Elevator bookings, strata rules, loading zones, stairs, steep driveways, storage timing, and parking are reviewed before moving day."],
        ["Tri-Cities coverage", "Coquitlam, Port Coquitlam, Port Moody, Burke Mountain, Maillardville, Austin Heights, Westwood Plateau, and nearby Lower Mainland areas."],
        ["Trust proof", "Family-owned since 1991, BBB Accredited, no subcontractors, valuation coverage options, and Great Canadian Van Lines agent support."],
      ],
      links: [
        ["Coquitlam Movers", "/coquitlam-bc/"],
        ["Packing in Coquitlam", "/packing-service-in-coquitlam-bc/"],
        ["Office Movers Coquitlam", "/office-movers-coquitlam/"],
        ["Corporate Relocation Coquitlam", "/corporate-moves-employee-relocation-in-coquitlam-bc/"],
        ["Port Coquitlam Movers", "/port-coquitlam/"],
        ["Port Moody Movers", "/local-movers-port-moody-bc/"],
        ["Burnaby Movers", "/local-movers-burnaby-bc/"],
        ["New Westminster Movers", "/local-movers-new-westminster-bc/"],
      ],
      faqs: [
        ["Do you provide local movers in Coquitlam?", "Yes. Purely Canadian Movers provides local moving services in Coquitlam for apartments, condos, houses, furniture moves, offices, and packing-supported moves."],
        ["What areas near Coquitlam do you serve?", "We serve Coquitlam, Port Coquitlam, Port Moody, Burnaby, New Westminster, Surrey, Vancouver, and the wider Lower Mainland."],
        ["How much does a local move in Coquitlam cost?", "The cost depends on the size of the move, crew size, access, elevators, stairs, packing, storage, and travel time. Request an estimate for a specific Coquitlam moving quote."],
        ["Can you help with Coquitlam condo and strata moves?", "Yes. We help plan elevator bookings, loading zones, strata move windows, parking, and access for Coquitlam condo and apartment moves."],
        ["Do you offer packing or storage for Coquitlam local moves?", "Yes. Packing, unpacking, short-term storage, long-term storage, and valuation coverage options can be included in a Coquitlam moving estimate."],
        ["Are you a direct moving company or a broker?", "Purely Canadian Movers is a direct moving company with no subcontractors, giving customers one accountable team from estimate to moving day."],
      ],
    },
    "/coquitlam-bc/": {
      title: "Coquitlam moving company for local, packing, office, and long-distance moves",
      intro:
        "This Coquitlam hub connects the local moving, packing, office moving, corporate relocation, storage, and long-distance services that matter most for Coquitlam searches. It also gives customers a clearer path to the most relevant Coquitlam moving quote.",
      highlights: [
        ["Local base", "Purely Canadian Movers is based in Coquitlam and has served Metro Vancouver since 1991."],
        ["Service cluster", "Local moves, packing, storage, office moves, corporate relocations, cross-border moves, valuation coverage, and long-distance moving."],
        ["Neighbourhood notes", "Crews plan around Coquitlam condos, townhomes, detached homes, strata rules, elevator bookings, steep driveways, and routes through Burke Mountain, Maillardville, Austin Heights, and Westwood Plateau."],
        ["Nearby coverage", "Port Coquitlam, Port Moody, Burnaby, New Westminster, Surrey, Langley, Maple Ridge, Pitt Meadows, and Vancouver."],
      ],
      links: [
        ["Local Movers in Coquitlam", "/local-movers-in-coquitlam-bc/"],
        ["Packing Service in Coquitlam", "/packing-service-in-coquitlam-bc/"],
        ["Office Movers Coquitlam", "/office-movers-coquitlam/"],
        ["Corporate Moves Coquitlam", "/corporate-moves-employee-relocation-in-coquitlam-bc/"],
        ["Port Coquitlam Movers", "/port-coquitlam/"],
        ["Port Moody Movers", "/port-moody/"],
        ["Storage", "/storage/"],
        ["Long-Distance Moving", "/long-distance/"],
      ],
      faqs: [
        ["Is Purely Canadian Movers based in Coquitlam?", "Yes. Purely Canadian Movers is based in Coquitlam and serves Metro Vancouver, the Lower Mainland, BC, Canada, and international routes."],
        ["What moving services do you offer in Coquitlam?", "Services include local moving, long-distance moving, packing, storage, office moving, corporate relocation, cross-border moving, and valuation coverage options."],
        ["Do you serve Port Coquitlam and Port Moody?", "Yes. The Coquitlam team also serves Port Coquitlam, Port Moody, Burnaby, New Westminster, Surrey, Langley, Maple Ridge, and surrounding areas."],
        ["Which Coquitlam page should I use for a local household move?", "Use the local movers in Coquitlam page for apartment, condo, house, furniture-only, seniors, and short-distance moves within Coquitlam and nearby Tri-Cities communities."],
        ["Can you help with Coquitlam packing, storage, and long-distance moves?", "Yes. Packing, storage, valuation coverage, and long-distance moving can be included in a Coquitlam estimate when the move needs more than local transportation."],
        ["What should I tell you before a Coquitlam estimate?", "Share your origin, destination, home size, access conditions, elevator or strata requirements, packing needs, storage timing, specialty items, and preferred move date."],
      ],
    },
    "/coquitlam/": {
      title: "Coquitlam local and long-distance movers",
      intro:
        "Purely Canadian Movers is based in Coquitlam and helps customers move locally in the Tri-Cities, across BC, and across Canada. Use this page for Coquitlam long-distance moving estimates, local moves, packing, storage, office moves, and valuation coverage planning.",
      highlights: [
        ["Long-distance routes from Coquitlam", "Coquitlam to Calgary, Edmonton, Toronto, Ottawa, Montreal, Vancouver Island, Halifax, and other cross-Canada destinations."],
        ["Direct mover proof", "Family-owned since 1991, BBB Accredited, no brokers, no subcontractors, and direct moving accountability from estimate to delivery."],
        ["Local Coquitlam support", "Crews plan around Coquitlam condos, townhomes, detached homes, strata rules, elevators, packing needs, storage timing, and access details."],
      ],
      links: [
        ["Long-Distance Moving", "/long-distance/"],
        ["Moving Cost Guide", "/long-distance-moving-cost-canada/"],
        ["Local Movers in Coquitlam", "/local-movers-in-coquitlam-bc/"],
        ["Coquitlam BC Moving Page", "/coquitlam-bc/"],
        ["Packing Service in Coquitlam", "/packing-service-in-coquitlam-bc/"],
        ["Storage Services", "/storage/"],
        ["Valuation Coverage", "/valuation-coverage-protection/"],
        ["Office Movers Coquitlam", "/office-movers-coquitlam/"],
        ["Contact for Estimate", "/contact/"],
      ],
      faqs: [
        ["Do you provide long-distance movers in Coquitlam, BC?", "Yes. Purely Canadian Movers helps Coquitlam customers plan long-distance moves across BC and Canada, including routes to Calgary, Edmonton, Toronto, Ottawa, Montreal, Vancouver Island, and other Canadian destinations."],
        ["Can you handle both local and long-distance moves from Coquitlam?", "Yes. Purely Canadian Movers supports Coquitlam local moves, packing, storage, office moves, and long-distance relocation with direct accountability and no subcontractors."],
        ["How much does a long-distance move from Coquitlam cost?", "Long-distance moving cost depends on route, shipment size, access, stairs, elevators, season, packing, storage, specialty items, and valuation coverage. A written estimate is the best way to price a Coquitlam move accurately."],
        ["Can packing and storage be included with a Coquitlam long-distance move?", "Yes. Packing, unpacking, short-term storage, long-term storage, and valuation coverage options can be included with Coquitlam long-distance moving estimates."],
      ],
    },
    "/packing-service-in-coquitlam-bc/": {
      title: "Coquitlam packing services for local, storage, and long-distance moves",
      intro:
        "Purely Canadian Movers helps Coquitlam customers prepare for moving day with full packing, partial packing, fragile-only packing, unpacking, supplies, and storage coordination. This page now gives clearer local intent for Coquitlam packing searches and links into the broader Coquitlam moving cluster.",
      highlights: [
        ["Packing options", "Full-home packing, kitchen packing, fragile-only packing, wardrobe boxes, unpacking, and packing support before local or long-distance moves."],
        ["Coquitlam access planning", "Crews plan around condo elevators, strata rules, loading zones, stairs, parking, storage dates, and neighbourhood access in Burke Mountain, Maillardville, Austin Heights, and Westwood Plateau."],
        ["Trust proof", "Family-owned since 1991, BBB Accredited, no subcontractors, valuation coverage options, and direct accountability from packing plan to moving day."],
      ],
      links: [
        ["Coquitlam Movers", "/coquitlam-bc/"],
        ["Local Movers in Coquitlam", "/local-movers-in-coquitlam-bc/"],
        ["Packing Services", "/packing/"],
        ["Storage Services", "/storage/"],
        ["Valuation Coverage", "/valuation-coverage-protection/"],
        ["Port Coquitlam Movers", "/port-coquitlam/"],
        ["Port Moody Movers", "/port-moody/"],
        ["Get a Packing Estimate", "/contact/"],
      ],
      faqs: [
        ["Do you provide packing services in Coquitlam?", "Yes. Purely Canadian Movers provides packing services in Coquitlam for apartments, condos, houses, offices, local moves, storage-supported moves, and long-distance moves."],
        ["Can I book partial packing instead of full packing?", "Yes. Customers can request full packing, partial packing, kitchen packing, fragile-only packing, wardrobe boxes, unpacking, or packing supplies depending on the move."],
        ["Do you pack fragile items for Coquitlam moves?", "Yes. Fragile items can be packed with appropriate materials, labelling, and handling instructions. Valuation coverage options can also be reviewed before moving day."],
        ["Can packing be combined with storage?", "Yes. Packing can be coordinated with short-term storage, long-term storage, delivery timing, and access requirements for Coquitlam and Metro Vancouver moves."],
        ["How much do Coquitlam packing services cost?", "Packing cost depends on the number of rooms, amount of fragile items, supplies needed, crew time, unpacking needs, and whether storage or long-distance moving is included."],
        ["Do you use subcontractors for packing?", "No. Purely Canadian Movers focuses on direct moving accountability and does not subcontract packing or moving work."],
      ],
    },
    "/local-movers-in-vancouver-bc/": {
      title: "Vancouver local movers with direct accountability and trust proof",
      intro:
        "Purely Canadian Movers serves Vancouver apartments, condos, detached homes, offices, and furniture moves with clearer local proof: family-owned since 1991, BBB Accredited, no subcontractors, valuation coverage options, and Great Canadian Van Lines agent support for longer routes.",
      highlights: [
        ["Vancouver move types", "Apartment moves, condo moves, houses, seniors moves, furniture-only moves, office moves, packing-supported moves, and storage-assisted moves."],
        ["Access planning", "Elevator bookings, loading zones, strata rules, parking, downtown access, laneways, stairs, and building move windows are reviewed before moving day."],
        ["Trust proof", "Family-owned since 1991, BBB Accredited, no subcontractors, valuation coverage options, and direct accountability from estimate to moving day."],
      ],
      links: [
        ["Local Moving", "/local/"],
        ["Vancouver Movers", "/vancouver/"],
        ["Packing Services", "/packing/"],
        ["Storage Services", "/storage/"],
        ["Office Movers Vancouver", "/office-movers-in-vancouver-bc/"],
        ["Long-Distance Moving", "/long-distance/"],
        ["Valuation Coverage", "/valuation-coverage-protection/"],
        ["Get a Vancouver Estimate", "/contact/"],
      ],
      faqs: [
        ["Do you provide local movers in Vancouver?", "Yes. Purely Canadian Movers handles Vancouver local moves for apartments, condos, detached homes, seniors moves, offices, furniture moves, and packing-supported moves."],
        ["Can you help with Vancouver condo and apartment moves?", "Yes. We help plan elevator bookings, loading zones, strata move windows, parking, stairs, and access for Vancouver condo and apartment moves."],
        ["How much do Vancouver local movers cost?", "Cost depends on crew size, truck time, access, stairs, elevators, packing, storage, travel time, and the amount being moved. A written estimate is the best way to price the move accurately."],
        ["Do you use subcontractors for Vancouver moves?", "No. Purely Canadian Movers focuses on direct accountability and does not subcontract moves."],
        ["Can packing, storage, or valuation coverage be added?", "Yes. Packing, unpacking, storage, and valuation coverage options can be included in a Vancouver moving estimate."],
      ],
    },
    "/port-coquitlam/": {
      title: "Port Coquitlam movers for local, packing, storage, and long-distance moves",
      intro:
        "Purely Canadian Movers supports Port Coquitlam customers as part of the Tri-Cities moving cluster. This page now adds stronger service proof, nearby-area links, and trust signals for Port Coquitlam local moves, packing, storage, and long-distance relocation.",
      highlights: [
        ["Port Coquitlam move types", "Condos, townhomes, detached homes, apartments, seniors moves, packing-supported moves, office moves, and storage-assisted moves."],
        ["Tri-Cities coverage", "Port Coquitlam, Coquitlam, Port Moody, Burke Mountain, Maillardville, Pitt Meadows, Maple Ridge, Burnaby, and New Westminster."],
        ["Trust proof", "Family-owned since 1991, BBB Accredited, no subcontractors, valuation coverage options, and Great Canadian Van Lines agent support."],
      ],
      links: [
        ["Coquitlam Movers", "/coquitlam-bc/"],
        ["Local Movers in Coquitlam", "/local-movers-in-coquitlam-bc/"],
        ["Port Moody Movers", "/port-moody/"],
        ["Pitt Meadows Movers", "/pitt-meadows/"],
        ["Packing Services", "/packing/"],
        ["Storage Services", "/storage/"],
        ["Long-Distance Moving", "/long-distance/"],
        ["Get an Estimate", "/contact/"],
      ],
      faqs: [
        ["Do you provide movers in Port Coquitlam?", "Yes. Purely Canadian Movers provides Port Coquitlam moving services for apartments, condos, townhomes, houses, offices, packing, storage, and long-distance moves."],
        ["Do you serve the wider Tri-Cities area?", "Yes. We serve Port Coquitlam, Coquitlam, Port Moody, Pitt Meadows, Maple Ridge, Burnaby, New Westminster, and nearby Lower Mainland areas."],
        ["Can you help with packing and storage in Port Coquitlam?", "Yes. Packing, unpacking, short-term storage, long-term storage, and valuation coverage options can be included with a Port Coquitlam estimate."],
        ["How much do Port Coquitlam movers cost?", "Cost depends on crew size, truck time, access, stairs, elevators, packing, storage, travel time, and the amount being moved. Request a written estimate for accurate pricing."],
        ["Do you use subcontractors for Port Coquitlam moves?", "No. Purely Canadian Movers focuses on direct moving accountability and does not subcontract moves."],
      ],
    },
    "/storage/": {
      title: "Moving storage with packing, pickup, delivery, and valuation options",
      intro:
        "Storage is a trust-heavy part of a move. Purely Canadian Movers helps coordinate storage timing, packing, pickup, delivery, access, and valuation coverage options with one accountable team serving Coquitlam, Metro Vancouver, and long-distance routes.",
      highlights: [
        ["Storage scenarios", "Short-term storage, long-term storage, downsizing, delayed possession dates, renovations, estate moves, office moves, and long-distance delivery timing."],
        ["Handled with the move", "Packing, inventory notes, pickup access, delivery timing, valuation coverage options, and communication are planned with the same moving team."],
        ["Trust proof", "Family-owned since 1991, BBB Accredited, no subcontractors, valuation coverage options, and direct accountability from pickup to delivery."],
      ],
      links: [
        ["Packing Services", "/packing/"],
        ["Local Moving", "/local/"],
        ["Long-Distance Moving", "/long-distance/"],
        ["Valuation Coverage", "/valuation-coverage-protection/"],
        ["Coquitlam Movers", "/coquitlam-bc/"],
        ["Get a Storage Estimate", "/contact/"],
      ],
      faqs: [
        ["Can storage be added to a moving estimate?", "Yes. Storage can be coordinated with local moves, long-distance moves, packing, delayed possession dates, renovations, downsizing, and office moves."],
        ["Do you help pack items before storage?", "Yes. Packing, labelling, fragile-item preparation, and supplies can be included before items go into storage."],
        ["How much does moving storage cost?", "Storage cost depends on volume, storage duration, pickup and delivery access, packing needs, and whether the move is local or long-distance."],
        ["Are valuation coverage options available for storage-supported moves?", "Yes. Valuation coverage options can be reviewed before booking so customers understand protection choices for eligible moves."],
        ["Do you use subcontractors for storage-supported moves?", "No. Purely Canadian Movers focuses on direct accountability and does not subcontract moving work."],
      ],
    },
    "/packing/": {
      title: "Metro Vancouver packing services with careful handling and trust proof",
      intro:
        "Purely Canadian Movers provides full packing, partial packing, fragile-only packing, unpacking, supplies, and storage coordination for Metro Vancouver and long-distance moves. This page now makes the trust proof clearer for customers comparing packing help.",
      highlights: [
        ["Packing options", "Full-home packing, kitchen packing, fragile-only packing, wardrobe boxes, unpacking, supplies, and packing support before storage or long-distance moving."],
        ["Care planning", "Fragile items, artwork, dishes, electronics, office equipment, elevators, parking, storage timing, and delivery needs are reviewed before packing begins."],
        ["Trust proof", "Family-owned since 1991, BBB Accredited, no subcontractors, valuation coverage options, and direct accountability from packing plan to moving day."],
      ],
      links: [
        ["Coquitlam Packing", "/packing-service-in-coquitlam-bc/"],
        ["Storage Services", "/storage/"],
        ["Local Moving", "/local/"],
        ["Long-Distance Moving", "/long-distance/"],
        ["Valuation Coverage", "/valuation-coverage-protection/"],
        ["Get a Packing Estimate", "/contact/"],
      ],
      faqs: [
        ["Do you provide packing services in Metro Vancouver?", "Yes. Purely Canadian Movers provides packing services for apartments, condos, houses, offices, local moves, storage-supported moves, and long-distance moves."],
        ["Can I book partial packing?", "Yes. Customers can request full packing, partial packing, kitchen packing, fragile-only packing, wardrobe boxes, unpacking, or supplies."],
        ["Can packing be combined with storage?", "Yes. Packing can be coordinated with short-term storage, long-term storage, delivery timing, and access requirements."],
        ["How much do packing services cost?", "Packing cost depends on rooms, fragile items, supplies, crew time, unpacking needs, storage timing, and whether the move is local or long-distance."],
        ["Do you use subcontractors for packing?", "No. Purely Canadian Movers focuses on direct accountability and does not subcontract packing or moving work."],
      ],
    },
    "/long-distance/": {
      title: "Long-distance movers in Canada with direct accountability",
      intro:
        "Long-distance moves carry more risk than short local moves, so customers need clear proof. Purely Canadian Movers supports cross-Canada moves with written estimates, packing, storage, valuation coverage options, no moving brokers, no random subcontractors, and Great Canadian Van Lines agent support.",
      highlights: [
        ["Long-distance planning", "Route timing, shipment size, access, stairs, elevators, packing, storage, seasonal timing, and specialty items are reviewed before booking."],
        ["Direct accountability", "No moving brokers. No random subcontractors. For long-distance moves, Purely Canadian Movers works as an authorized agent of Great Canadian Van Lines, using a coordinated national van line network rather than handing your move to an unknown third-party mover."],
        ["Trust proof", "Family-owned since 1991, BBB Accredited, valuation coverage options, and Great Canadian Van Lines agent support for national moves."],
      ],
      links: [
        ["Moving Cost Guide", "/long-distance-moving-cost-canada/"],
        ["Coquitlam Long-Distance Movers", "/coquitlam/"],
        ["Cross-Country Movers", "/cross-country-movers/"],
        ["Great Canadian Van Lines Agent", "/great-canadian-vanlines-agent/"],
        ["Packing Services", "/packing/"],
        ["Storage Services", "/storage/"],
        ["Valuation Coverage", "/valuation-coverage-protection/"],
        ["Get a Long-Distance Estimate", "/contact/"],
      ],
      faqs: [
        ["What makes a long-distance moving estimate accurate?", "An accurate estimate should consider route, shipment size, access, stairs, elevators, packing, storage, season, specialty items, and valuation coverage options."],
        ["Do you use subcontractors for long-distance moves?", "Purely Canadian Movers does not operate like a moving broker and does not hand long-distance moves to unknown third-party movers. Cross-Canada moves are coordinated through Purely Canadian Movers and the Great Canadian Van Lines agent network."],
        ["Can packing and storage be added to a long-distance move?", "Yes. Packing, unpacking, short-term storage, long-term storage, and valuation coverage options can be included in a long-distance estimate."],
        ["Are you connected to a national moving network?", "Yes. Purely Canadian Movers is a Great Canadian Van Lines agent, combining local service with cross-Canada route support."],
        ["How do I compare long-distance movers safely?", "Compare written estimates, years in business, BBB accreditation, direct accountability, valuation coverage options, service areas, and whether the mover uses brokers or subcontractors."],
      ],
    },
    "/cross-country-movers/": {
      title: "Cross-country movers with route planning, valuation options, and national support",
      intro:
        "Cross-country moving across Canada needs stronger proof than a generic quote page. Purely Canadian Movers combines local accountability with Great Canadian Van Lines agent support, valuation coverage options, packing, storage, and route-specific planning.",
      highlights: [
        ["Coast-to-coast planning", "Shipment size, access, route timing, packing, storage, specialty items, and delivery windows are reviewed before the estimate is finalized."],
        ["National support", "Great Canadian Van Lines agent support helps with cross-Canada coordination while keeping Purely Canadian Movers directly accountable."],
        ["Trust proof", "Family-owned since 1991, BBB Accredited, no moving brokers, no random subcontractors, written estimates, and valuation coverage options."],
      ],
      links: [
        ["Long-Distance Moving", "/long-distance/"],
        ["Moving Cost Guide", "/long-distance-moving-cost-canada/"],
        ["Great Canadian Van Lines Agent", "/great-canadian-vanlines-agent/"],
        ["Packing Services", "/packing/"],
        ["Storage Services", "/storage/"],
        ["Valuation Coverage", "/valuation-coverage-protection/"],
        ["Get a Cross-Country Estimate", "/contact/"],
      ],
      faqs: [
        ["Do you handle cross-country moves across Canada?", "Yes. Purely Canadian Movers supports cross-country moves across Canada with route planning, packing, storage, and valuation coverage options."],
        ["How much does a cross-country move cost?", "Cost depends on route, shipment size, access, weight or volume, season, packing, storage, specialty items, and delivery timing."],
        ["Do you use subcontractors for cross-country moves?", "No. Purely Canadian Movers focuses on direct accountability and does not subcontract moves."],
        ["Can storage be included in a cross-country move?", "Yes. Storage can be coordinated when pickup and delivery dates do not line up or when customers need temporary holding."],
        ["What trust signals should I check before booking?", "Check years in business, BBB accreditation, written estimates, valuation coverage options, a real local address, and whether the mover uses brokers or subcontractors."],
      ],
    },
    "/canada-usa/": {
      title: "Canada-USA movers with customs-aware planning and direct accountability",
      intro:
        "Moving from Canada to the United States involves more than booking a truck. Purely Canadian Movers helps customers plan cross-border household moves with written estimates, packing, storage, valuation coverage options, inventory preparation, and clear customs-document expectations.",
      highlights: [
        ["Cross-border planning", "Origin and destination access, shipment size, packing, inventory notes, customs paperwork expectations, route timing, and delivery coordination are reviewed before booking."],
        ["No broker-style handoffs", "Purely Canadian Movers coordinates your move directly and works through established van line support rather than handing your shipment to an unknown third-party mover."],
        ["Trust proof", "Family-owned since 1991, BBB Accredited, Great Canadian Van Lines agent support, valuation coverage options, and cross-border moving experience."],
        ["Customs-aware preparation", "Customers are guided on common moving paperwork needs, including household goods inventories and U.S. Customs Form 3299 where applicable."],
      ],
      sections: [
        {
          title: "What to plan before moving from Canada to the U.S.",
          body:
            "A Canada to U.S. relocation usually has several tracks happening at the same time: your moving estimate, customs paperwork, immigration status, banking, healthcare, tax planning, storage timing, and vehicle import decisions. Purely Canadian Movers focuses on the household goods move, while customers should confirm immigration, tax, healthcare, and vehicle requirements with the appropriate government agency or qualified professional.",
          bullets: [
            "Confirm that you have the legal right to live or work in the United States before moving household goods.",
            "Speak with a cross-border tax professional before your departure date if you own investments, real estate, a business, or registered accounts.",
            "Arrange U.S. healthcare coverage or temporary bridge coverage before provincial coverage ends.",
            "Plan banking, credit, and address changes early, especially if you will need a U.S. lease, mortgage, or vehicle financing.",
          ],
        },
        {
          title: "Common customs documents for household goods",
          body:
            "Exact requirements depend on your status and destination, but most cross-border household moves require identification, a detailed inventory, and completed customs forms before the shipment can clear the border. Incomplete paperwork is one of the most common causes of delay.",
          bullets: [
            "Passport or government photo identification for the person moving.",
            "A secondary piece of photo identification when requested.",
            "Completed U.S. Customs Form 3299 for household goods entering the United States.",
            "Visa, work authorization, green card, I-94 record, or other status documentation when applicable.",
            "A clear inventory of owner-packed cartons, with cartons labelled by contents.",
          ],
        },
        {
          title: "Items that need extra attention at the border",
          body:
            "Most normal household goods can move across the border, but some items may be restricted, delayed, inspected, or require separate handling. Tell your moving consultant early if any of these apply.",
          bullets: [
            "Plants, soil, fresh food, meat, dairy, and other organic materials may be restricted or rejected.",
            "Firearms, ammunition, alcohol, and regulated goods require advance discussion and may need separate paperwork.",
            "Vehicles are not treated the same as household goods and require separate U.S. DOT, EPA, and customs processing.",
            "Goods made from protected wildlife or endangered species may be prohibited.",
          ],
        },
        {
          title: "How Canada-USA moving costs are priced",
          body:
            "Cross-border moving costs depend on route, shipment size, access, packing, storage, timing, customs requirements, and whether pricing is based on weight or volume. A visual or detailed inventory-based estimate is the safest way to price a Canada-USA move.",
          bullets: [
            "Small apartment or partial-load moves to nearby U.S. states may cost less than full-house moves across the continent.",
            "Packing, fragile items, storage, shuttle service, long carries, stairs, elevators, and specialty items can affect the estimate.",
            "Delivery windows depend on route, shipment size, scheduling, consolidation, weather, and customs clearance.",
            "Valuation coverage options should be reviewed before booking so expectations are clear before loading day.",
          ],
        },
      ],
      links: [
        ["Long-Distance Moving", "/long-distance/"],
        ["Cross-Country Movers", "/cross-country-movers/"],
        ["Great Canadian Van Lines Agent", "/great-canadian-vanlines-agent/"],
        ["Overseas Moving", "/overseas/"],
        ["Packing Services", "/packing/"],
        ["Storage Services", "/storage/"],
        ["Valuation Coverage", "/valuation-coverage-protection/"],
        ["Get a Cross-Border Estimate", "/contact/"],
      ],
      faqs: [
        ["Do you handle moves between Canada and the United States?", "Yes. Purely Canadian Movers helps customers plan Canada-USA moves with route planning, packing, valuation coverage options, and cross-border coordination."],
        ["What information is needed for a Canada-USA moving estimate?", "Share the origin, destination, home size, inventory, access conditions, preferred date, packing needs, storage timing, specialty items, and any documentation questions."],
        ["What paperwork is commonly needed for a Canada to U.S. household move?", "Common requirements include photo identification, a household goods inventory, U.S. Customs Form 3299, and visa, work authorization, green card, or I-94 documentation when applicable. Requirements can vary, so customers should confirm their situation before moving day."],
        ["Can packing and storage be included?", "Yes. Packing, unpacking, storage, and valuation coverage options can be included in a Canada-USA moving estimate."],
        ["How are Canada-USA moving costs calculated?", "Cross-border moving cost depends on route, shipment size, access, weight or volume, packing, storage, specialty items, timing, customs requirements, and valuation coverage options."],
        ["Do you use brokers for cross-border moves?", "No. Purely Canadian Movers does not operate like a moving broker. Your move is coordinated through Purely Canadian Movers with established van line support instead of being handed to an unknown third-party mover."],
        ["Can vehicles move with household goods?", "Vehicles are handled separately from household goods and may require U.S. DOT, EPA, and customs paperwork. Ask about vehicle shipping early if you need it coordinated with your household move."],
        ["How do I reduce risk on a cross-border move?", "Start with a written estimate, confirm valuation coverage options, provide clear inventory details, label owner-packed cartons, and work with a direct mover rather than a broker."],
      ],
    },
    "/overseas/": {
      title: "Overseas moving services with packing, planning, and trust proof",
      intro:
        "Overseas moves require more preparation than a standard local move. Purely Canadian Movers supports international moving preparation with careful packing, inventory planning, documentation expectations, valuation coverage options, storage timing, and direct accountability.",
      highlights: [
        ["International preparation", "Packing, fragile items, inventory notes, timing, access, storage, documentation expectations, and destination coordination are discussed before booking."],
        ["Trust and handling", "International moves benefit from clear written estimates, careful packing, valuation coverage options, and one accountable moving team."],
        ["Trust proof", "Family-owned since 1991, BBB Accredited, no subcontractors, international moving experience, and valuation coverage options."],
      ],
      links: [
        ["Canada-USA Moving", "/canada-usa/"],
        ["Long-Distance Moving", "/long-distance/"],
        ["Packing Services", "/packing/"],
        ["Storage Services", "/storage/"],
        ["Valuation Coverage", "/valuation-coverage-protection/"],
        ["Get an Overseas Estimate", "/contact/"],
      ],
      faqs: [
        ["Do you help with overseas moves?", "Yes. Purely Canadian Movers helps customers prepare for overseas moves with packing, inventory planning, storage timing, valuation coverage options, and moving coordination."],
        ["What should I prepare for an international moving estimate?", "Share origin, destination, shipment size, access details, packing needs, storage timing, preferred dates, and any specialty items."],
        ["Can packing be included for overseas moves?", "Yes. Packing, fragile-item preparation, supplies, and unpacking support can be discussed as part of the estimate."],
        ["Are valuation coverage options available?", "Yes. Valuation coverage options can be reviewed before booking so customers understand available protection choices."],
        ["Do you use subcontractors?", "No. Purely Canadian Movers focuses on direct accountability and does not subcontract moving work."],
      ],
    },
    "/x-country/": {
      title: "Cross-country moving cost guide with trust proof and quote planning",
      intro:
        "A cross-country moving cost guide should explain more than a price range. Purely Canadian Movers helps customers compare route, shipment size, packing, storage, access, valuation coverage, and written estimate details before booking.",
      highlights: [
        ["Cost factors", "Route distance, shipment weight or volume, home size, access, stairs, elevators, season, packing, storage, specialty items, and delivery timing."],
        ["Estimate proof", "Written estimates, direct accountability, no subcontractors, and valuation coverage options help customers compare cross-country movers safely."],
        ["Trust proof", "Family-owned since 1991, BBB Accredited, Great Canadian Van Lines agent support, and cross-Canada moving experience."],
      ],
      links: [
        ["Moving Cost Guide", "/long-distance-moving-cost-canada/"],
        ["Cross-Country Movers", "/cross-country-movers/"],
        ["Long-Distance Moving", "/long-distance/"],
        ["Packing Services", "/packing/"],
        ["Storage Services", "/storage/"],
        ["Valuation Coverage", "/valuation-coverage-protection/"],
        ["Get a Written Estimate", "/contact/"],
      ],
      faqs: [
        ["What affects cross-country moving cost?", "Cost depends on route, shipment size, access, weight or volume, season, packing, storage, specialty items, and delivery timing."],
        ["Are cross-country cost ranges guaranteed?", "No. Cost ranges are planning estimates. A written quote should be based on the specific route, inventory, access, dates, and services needed."],
        ["Can packing and storage change the cost?", "Yes. Packing, unpacking, supplies, storage duration, pickup access, delivery access, and specialty items can affect the final estimate."],
        ["Do you use subcontractors for cross-country moves?", "No. Purely Canadian Movers focuses on direct accountability and does not subcontract moves."],
        ["What trust proof should I look for?", "Look for years in business, BBB accreditation, written estimates, valuation coverage options, direct accountability, and national route support."],
      ],
    },
    "/office/": {
      title: "Metro Vancouver office movers with business trust proof",
      intro:
        "Office moves need timing, access, and accountability. Purely Canadian Movers helps Metro Vancouver businesses plan desks, equipment, files, elevators, loading access, after-hours moves, storage, packing, and valuation coverage options.",
      highlights: [
        ["Office move planning", "Desks, chairs, files, equipment, meeting rooms, elevator bookings, loading zones, building rules, after-hours timing, and phased moves."],
        ["Business continuity", "Clear planning, direct communication, packing support, storage timing, and valuation coverage options help reduce disruption."],
        ["Trust proof", "Family-owned since 1991, BBB Accredited, no subcontractors, valuation coverage options, and direct accountability for commercial moves."],
      ],
      links: [
        ["Office Movers Vancouver", "/office-movers-in-vancouver-bc/"],
        ["Office Movers Coquitlam", "/office-movers-coquitlam/"],
        ["Corporate Relocation", "/corporate-moves-employee-relocation-in-coquitlam-bc/"],
        ["Packing Services", "/packing/"],
        ["Storage Services", "/storage/"],
        ["Valuation Coverage", "/valuation-coverage-protection/"],
        ["Get an Office Estimate", "/contact/"],
      ],
      faqs: [
        ["Do you provide office movers in Metro Vancouver?", "Yes. Purely Canadian Movers helps with office moves, equipment moves, furniture moves, packing, storage, and phased commercial relocation."],
        ["Can you move offices after hours?", "After-hours or phased timing can be discussed during the estimate so the move plan fits building rules and business needs."],
        ["Can packing and storage be included?", "Yes. Packing, labelling, storage, delivery timing, and valuation coverage options can be included in an office moving estimate."],
        ["Do you use subcontractors for office moves?", "No. Purely Canadian Movers focuses on direct accountability and does not subcontract moving work."],
        ["What affects office moving cost?", "Cost depends on inventory, crew size, access, elevators, stairs, packing, storage, distance, timing, and equipment or specialty items."],
      ],
    },
    "/office-movers-in-vancouver-bc/": {
      title: "Vancouver office movers for commercial moves, access planning, and storage",
      intro:
        "Purely Canadian Movers helps Vancouver businesses plan office moves with stronger trust proof: family-owned since 1991, BBB Accredited, no subcontractors, valuation coverage options, and direct communication from estimate to move day.",
      highlights: [
        ["Vancouver office access", "Downtown loading zones, elevators, building move windows, parking, strata or property rules, stairs, and phased timing are reviewed before moving day."],
        ["Commercial move support", "Desks, furniture, files, equipment, packing, labelling, storage, delivery timing, and after-hours planning can be included."],
        ["Trust proof", "Family-owned since 1991, BBB Accredited, no subcontractors, valuation coverage options, and direct accountability for business moves."],
      ],
      links: [
        ["Office Moving", "/office/"],
        ["Corporate Relocation", "/corporate-moves-employee-relocation-in-coquitlam-bc/"],
        ["Local Movers Vancouver", "/local-movers-in-vancouver-bc/"],
        ["Packing Services", "/packing/"],
        ["Storage Services", "/storage/"],
        ["Valuation Coverage", "/valuation-coverage-protection/"],
        ["Get a Vancouver Office Estimate", "/contact/"],
      ],
      faqs: [
        ["Do you provide office movers in Vancouver?", "Yes. Purely Canadian Movers provides Vancouver office moving support for furniture, files, equipment, packing, storage, and commercial relocation."],
        ["Can you plan around building move windows?", "Yes. Elevator bookings, loading zones, parking, property rules, and after-hours timing can be reviewed before moving day."],
        ["Can storage be included with a Vancouver office move?", "Yes. Storage can be coordinated for phased moves, renovations, delayed possession dates, or equipment that cannot move immediately."],
        ["Do you use subcontractors for office moves?", "No. Purely Canadian Movers focuses on direct accountability and does not subcontract moving work."],
        ["How much does a Vancouver office move cost?", "Cost depends on inventory, crew size, access, elevators, stairs, packing, storage, distance, timing, and equipment or specialty items."],
      ],
    },
    "/corporate-moves-employee-relocation-in-coquitlam-bc/": {
      title: "Coquitlam corporate relocation with employee moving support and trust proof",
      intro:
        "Corporate and employee relocation needs clear accountability. Purely Canadian Movers supports Coquitlam businesses with employee moves, office relocation, packing, storage, long-distance coordination, valuation coverage options, and direct moving communication.",
      highlights: [
        ["Relocation support", "Employee household moves, office moves, packing, storage, long-distance routes, move timing, access planning, and valuation coverage options."],
        ["Business trust", "Written estimates, direct communication, no subcontractors, and clear service links help HR teams and employees compare moving support."],
        ["Trust proof", "Family-owned since 1991, BBB Accredited, Great Canadian Van Lines agent support, valuation coverage options, and Coquitlam-based accountability."],
      ],
      links: [
        ["Office Moving", "/office/"],
        ["Office Movers Coquitlam", "/office-movers-coquitlam/"],
        ["Coquitlam Movers", "/coquitlam-bc/"],
        ["Packing Services", "/packing/"],
        ["Storage Services", "/storage/"],
        ["Long-Distance Moving", "/long-distance/"],
        ["Get a Corporate Estimate", "/contact/"],
      ],
      faqs: [
        ["Do you help with corporate employee relocation in Coquitlam?", "Yes. Purely Canadian Movers supports employee household moves, office relocation, packing, storage, and long-distance coordination for Coquitlam businesses."],
        ["Can employee moves include packing and storage?", "Yes. Packing, unpacking, storage, valuation coverage options, and route planning can be included depending on employee needs."],
        ["Do you support long-distance employee relocation?", "Yes. Long-distance routes can be planned with Great Canadian Van Lines agent support and direct communication from Purely Canadian Movers."],
        ["Do you use subcontractors for corporate moves?", "No. Purely Canadian Movers focuses on direct accountability and does not subcontract moving work."],
        ["What should a business provide for an estimate?", "Share origin and destination details, employee move dates, home size, access conditions, packing needs, storage timing, and any office or HR requirements."],
      ],
    },
    "/movers-calgary-to-edmonton/": {
      title: "Calgary to Edmonton movers with Alberta route planning and trust proof",
      intro:
        "A Calgary to Edmonton move still needs a clear written plan. Purely Canadian Movers helps customers compare route timing, shipment size, access, packing, storage, valuation coverage options, and direct accountability before booking.",
      highlights: [
        ["Route details", "Calgary pickup access, Edmonton delivery access, stairs, elevators, packing, storage timing, season, shipment size, and specialty items affect the estimate."],
        ["Trust proof", "Family-owned since 1991, BBB Accredited, no subcontractors, valuation coverage options, and long-distance moving experience."],
        ["Estimate clarity", "Written estimates and direct communication help customers compare Alberta movers and avoid broker confusion."],
      ],
      links: [
        ["Long-Distance Moving", "/long-distance/"],
        ["Moving Cost Guide", "/long-distance-moving-cost-canada/"],
        ["Packing Services", "/packing/"],
        ["Storage Services", "/storage/"],
        ["Valuation Coverage", "/valuation-coverage-protection/"],
        ["Get a Route Estimate", "/contact/"],
      ],
      faqs: [
        ["Do you move from Calgary to Edmonton?", "Yes. Purely Canadian Movers can help plan Calgary to Edmonton moves with route planning, packing, storage, and valuation coverage options."],
        ["How much does a Calgary to Edmonton move cost?", "Cost depends on shipment size, access, stairs, elevators, packing, storage, season, and the amount being moved."],
        ["Can packing or storage be included?", "Yes. Packing, unpacking, storage, and valuation coverage options can be included in the estimate."],
        ["Do you use subcontractors?", "No. Purely Canadian Movers focuses on direct accountability and does not subcontract moves."],
      ],
    },
    "/movers-edmonton-to-calgary/": {
      title: "Edmonton to Calgary movers with Alberta route planning and direct accountability",
      intro:
        "An Edmonton to Calgary move should include more than a basic price. Purely Canadian Movers helps plan access, shipment size, packing, storage, valuation coverage options, and route timing with direct moving accountability.",
      highlights: [
        ["Route details", "Edmonton pickup access, Calgary delivery access, stairs, elevators, parking, packing, storage timing, season, shipment size, and specialty items affect the estimate."],
        ["Trust proof", "Family-owned since 1991, BBB Accredited, no subcontractors, valuation coverage options, and long-distance moving experience."],
        ["Estimate clarity", "Written estimates and one accountable moving team help customers compare movers safely."],
      ],
      links: [
        ["Long-Distance Moving", "/long-distance/"],
        ["Moving Cost Guide", "/long-distance-moving-cost-canada/"],
        ["Packing Services", "/packing/"],
        ["Storage Services", "/storage/"],
        ["Valuation Coverage", "/valuation-coverage-protection/"],
        ["Get a Route Estimate", "/contact/"],
      ],
      faqs: [
        ["Do you move from Edmonton to Calgary?", "Yes. Purely Canadian Movers can help plan Edmonton to Calgary moves with route planning, packing, storage, and valuation coverage options."],
        ["How much does an Edmonton to Calgary move cost?", "Cost depends on shipment size, access, stairs, elevators, packing, storage, season, and the amount being moved."],
        ["Can storage be included if dates do not line up?", "Yes. Storage can be coordinated when pickup and delivery dates do not align."],
        ["Do you use subcontractors?", "No. Purely Canadian Movers focuses on direct accountability and does not subcontract moves."],
      ],
    },
    "/movers-edmonton-to-toronto/": {
      title: "Edmonton to Toronto movers with cost planning, transit timing, and trust proof",
      intro:
        "An Edmonton to Toronto move is a major long-distance relocation across Canada. Purely Canadian Movers helps customers compare estimated cost, shipment size, access, packing, storage, valuation coverage options, and delivery timing before booking.",
      highlights: [
        ["Route cost factors", "Final price depends on weight or volume, Edmonton pickup access, Toronto or GTA delivery access, stairs, elevators, long carries, packing, storage, season, and specialty items."],
        ["Typical transit", "Edmonton to Toronto long-distance moves are commonly planned around a 7-16 day transit window, depending on shipment size, routing, consolidation, scheduling, weather, and access."],
        ["Trust proof", "Family-owned since 1991, BBB Accredited, Great Canadian Van Lines agent support, valuation coverage options, and direct moving accountability."],
      ],
      links: [
        ["Full Moving Cost Guide", "/long-distance-moving-cost-canada/"],
        ["Edmonton Long-Distance Movers", "/edmonton-long-distance-movers/"],
        ["Toronto Long-Distance Movers", "/toronto-long-distance-movers/"],
        ["Long-Distance Moving", "/long-distance/"],
        ["Packing Services", "/packing/"],
        ["Storage Services", "/storage/"],
        ["Valuation Coverage", "/valuation-coverage-protection/"],
        ["Great Canadian Van Lines Agent", "/great-canadian-vanlines-agent/"],
        ["Get an Edmonton to Toronto Estimate", "/contact/"],
      ],
      faqs: [
        ["How much does it cost to move from Edmonton to Toronto?", "An Edmonton to Toronto move is commonly estimated from about $2,500 for a small shipment to $10,000+ for a larger home. A 1-2 bedroom move is often estimated around $4,500-$7,000. Final cost depends on weight or volume, access, packing, storage, timing, and valuation coverage."],
        ["How long does an Edmonton to Toronto move take?", "A typical Edmonton to Toronto moving transit window is about 7-16 days, depending on shipment size, scheduling, route planning, consolidation, weather, and access at pickup and delivery."],
        ["What affects the price of an Edmonton to Toronto move?", "Shipment weight or volume, home size, stairs, elevators, parking, long carries, packing, storage, specialty items, season, and exact pickup and delivery addresses can all affect the final quote."],
        ["Is Edmonton to Toronto moving pricing based on weight or volume?", "Long-distance moving estimates may be based on weight or volume depending on the shipment, route, and estimate process. Purely Canadian Movers reviews inventory details before preparing a written quote."],
        ["Can packing or storage be included with an Edmonton to Toronto move?", "Yes. Packing, unpacking, supplies, short-term storage, long-term storage, and valuation coverage options can be included in an Edmonton to Toronto moving estimate."],
      ],
    },
    "/edmonton-to-toronto-movers/": {
      title: "Edmonton to Toronto movers with cost planning, transit timing, and trust proof",
      intro:
        "An Edmonton to Toronto move is a major long-distance relocation across Canada. Purely Canadian Movers helps customers compare estimated cost, shipment size, access, packing, storage, valuation coverage options, and delivery timing before booking.",
      highlights: [
        ["Route cost factors", "Final price depends on weight or volume, Edmonton pickup access, Toronto or GTA delivery access, stairs, elevators, long carries, packing, storage, season, and specialty items."],
        ["Typical transit", "Edmonton to Toronto long-distance moves are commonly planned around a 7-16 day transit window, depending on shipment size, routing, consolidation, scheduling, weather, and access."],
        ["Trust proof", "Family-owned since 1991, BBB Accredited, Great Canadian Van Lines agent support, valuation coverage options, and direct moving accountability."],
      ],
      links: [
        ["Full Moving Cost Guide", "/long-distance-moving-cost-canada/"],
        ["Edmonton Long-Distance Movers", "/edmonton-long-distance-movers/"],
        ["Toronto Long-Distance Movers", "/toronto-long-distance-movers/"],
        ["Long-Distance Moving", "/long-distance/"],
        ["Packing Services", "/packing/"],
        ["Storage Services", "/storage/"],
        ["Valuation Coverage", "/valuation-coverage-protection/"],
        ["Great Canadian Van Lines Agent", "/great-canadian-vanlines-agent/"],
        ["Get an Edmonton to Toronto Estimate", "/contact/"],
      ],
      faqs: [
        ["How much does it cost to move from Edmonton to Toronto?", "An Edmonton to Toronto move is commonly estimated from about $2,500 for a small shipment to $10,000+ for a larger home. A 1-2 bedroom move is often estimated around $4,500-$7,000. Final cost depends on weight or volume, access, packing, storage, timing, and valuation coverage."],
        ["How long does an Edmonton to Toronto move take?", "A typical Edmonton to Toronto moving transit window is about 7-16 days, depending on shipment size, scheduling, route planning, consolidation, weather, and access at pickup and delivery."],
        ["What affects the price of an Edmonton to Toronto move?", "Shipment weight or volume, home size, stairs, elevators, parking, long carries, packing, storage, specialty items, season, and exact pickup and delivery addresses can all affect the final quote."],
        ["Is Edmonton to Toronto moving pricing based on weight or volume?", "Long-distance moving estimates may be based on weight or volume depending on the shipment, route, and estimate process. Purely Canadian Movers reviews inventory details before preparing a written quote."],
        ["Can packing or storage be included with an Edmonton to Toronto move?", "Yes. Packing, unpacking, supplies, short-term storage, long-term storage, and valuation coverage options can be included in an Edmonton to Toronto moving estimate."],
      ],
    },
    "/movers-vancouver-to-halifax/": {
      title: "Vancouver to Halifax movers with coast-to-coast planning and trust proof",
      intro:
        "A Vancouver to Halifax move is a major coast-to-coast relocation. Purely Canadian Movers helps plan shipment size, packing, storage, route timing, valuation coverage options, and written estimates with direct accountability.",
      highlights: [
        ["Coast-to-coast details", "Route distance, pickup and delivery access, shipment weight or volume, stairs, elevators, packing, storage, season, and specialty items affect the estimate."],
        ["National support", "Great Canadian Van Lines agent support helps with cross-Canada coordination while Purely Canadian Movers remains directly accountable."],
        ["Trust proof", "Family-owned since 1991, BBB Accredited, no subcontractors, valuation coverage options, and written estimate planning."],
      ],
      links: [
        ["Long-Distance Moving", "/long-distance/"],
        ["Cross-Country Movers", "/cross-country-movers/"],
        ["Moving Cost Guide", "/long-distance-moving-cost-canada/"],
        ["Packing Services", "/packing/"],
        ["Storage Services", "/storage/"],
        ["Valuation Coverage", "/valuation-coverage-protection/"],
        ["Get a Vancouver to Halifax Estimate", "/contact/"],
      ],
      faqs: [
        ["Do you move from Vancouver to Halifax?", "Yes. Purely Canadian Movers helps plan Vancouver to Halifax and other coast-to-coast moves across Canada."],
        ["How much does a Vancouver to Halifax move cost?", "Cost depends on shipment size, route distance, access, stairs, elevators, packing, storage, season, and specialty items."],
        ["Can packing and storage be included?", "Yes. Packing, unpacking, storage, and valuation coverage options can be included in the estimate."],
        ["Do you use subcontractors for coast-to-coast moves?", "No. Purely Canadian Movers focuses on direct accountability and does not subcontract moves."],
        ["What should I compare before booking?", "Compare written estimates, years in business, BBB accreditation, valuation coverage options, direct accountability, and whether the mover is a broker or direct mover."],
      ],
    },
    "/toronto-to-calgary-movers/": {
      title: "Toronto to Calgary moving cost, prices, and transit time",
      intro:
        "A Toronto to Calgary move typically ranges from about $2,500 for a small shipment to $10,000+ for a larger home. Many 1-2 bedroom Toronto to Calgary moves are estimated around $4,500-$7,000, depending on shipment weight or volume, access, packing, storage, timing, and valuation coverage.",
      highlights: [
        ["Route cost factors", "Final price depends on weight or volume, pickup access in the GTA, Calgary delivery access, stairs, elevators, long carries, packing, storage, season, and specialty items."],
        ["Typical transit", "Toronto to Calgary long-distance moves are commonly planned around a 7-14 day transit window, depending on shipment size, routing, consolidation, and scheduling."],
        ["Trust proof", "Family-owned since 1991, BBB Accredited, Great Canadian Van Lines agent support, valuation coverage options, and direct moving accountability."],
      ],
      links: [
        ["Full Moving Cost Guide", "/long-distance-moving-cost-canada/"],
        ["Toronto Long-Distance Movers", "/toronto-long-distance-movers/"],
        ["Calgary Long-Distance Movers", "/calgary-long-distance-movers/"],
        ["Long-Distance Moving", "/long-distance/"],
        ["Packing Services", "/packing/"],
        ["Storage Services", "/storage/"],
        ["Valuation Coverage", "/valuation-coverage-protection/"],
        ["Get a Toronto to Calgary Estimate", "/contact/"],
      ],
      faqs: [
        ["How much does it cost to move from Toronto to Calgary?", "A Toronto to Calgary move is commonly estimated from about $2,500 for a small shipment to $10,000+ for a larger home. A 1-2 bedroom move is often estimated around $4,500-$7,000. Final cost depends on weight or volume, access, packing, storage, timing, and valuation coverage."],
        ["How long does a Toronto to Calgary move take?", "A typical Toronto to Calgary moving transit window is about 7-14 days, depending on shipment size, scheduling, route planning, consolidation, weather, and access at pickup and delivery."],
        ["What affects the price of a Toronto to Calgary move?", "Shipment weight or volume, home size, stairs, elevators, parking, long carries, packing, storage, specialty items, season, and exact pickup and delivery addresses can all affect the final quote."],
        ["Is Toronto to Calgary moving pricing based on weight or volume?", "Long-distance moving estimates may be based on weight or volume depending on the shipment, route, and estimate process. Purely Canadian Movers reviews inventory details before preparing a written quote."],
        ["Can packing or storage be included with a Toronto to Calgary move?", "Yes. Packing, unpacking, supplies, short-term storage, long-term storage, and valuation coverage options can be included in a Toronto to Calgary moving estimate."],
      ],
    },
    "/winnipeg-to-calgary-movers/": {
      title: "Winnipeg to Calgary moving cost, distance, and transit time",
      intro:
        "A Winnipeg to Calgary move is approximately 1,320 km by road. Planning figures start at $2,300+ for a studio, $3,200+ for a 1-bedroom, $5,100+ for a 2-bedroom, $8,200+ for a 3-bedroom, and $12,000+ for a 4+ bedroom home, depending on shipment weight or volume, pickup access, delivery access, packing, storage, timing, and Declared Value Protection.",
      highlights: [
        ["Route distance", "Winnipeg to Calgary is about 1,320 km by road, depending on the exact pickup and delivery addresses."],
        ["Typical transit", "Winnipeg to Calgary long-distance moves are commonly planned around a 3–11 day transit window, depending on shipment size, route planning, consolidation, scheduling, and access."],
        ["Trust proof", "Family-owned since 1991, BBB Accredited, Great Canadian Van Lines agent support, Declared Value Protection options, and direct moving accountability."],
      ],
      links: [
        ["Full Moving Cost Guide", "/long-distance-moving-cost-canada/"],
        ["Calgary Long-Distance Movers", "/calgary-long-distance-movers/"],
        ["Long-Distance Moving", "/long-distance/"],
        ["Packing Services", "/packing/"],
        ["Storage Services", "/storage/"],
        ["Declared Value Protection", "/valuation-coverage-protection/"],
        ["Great Canadian Van Lines Agent", "/great-canadian-vanlines-agent/"],
        ["Get a Winnipeg to Calgary Estimate", "/contact/"],
      ],
      faqs: [
        ["How much does it cost to move from Winnipeg to Calgary?", "Planning figures for Winnipeg to Calgary start at $2,300+ for a studio, $3,200+ for a 1-bedroom, $5,100+ for a 2-bedroom, $8,200+ for a 3-bedroom, and $12,000+ for a 4+ bedroom home. Final cost depends on weight or volume, access, packing, storage, timing, and Declared Value Protection."],
        ["How long does a Winnipeg to Calgary move take?", "A typical Winnipeg to Calgary moving transit window is about 3–11 days, depending on shipment size, scheduling, route planning, consolidation, weather, and access at pickup and delivery."],
        ["What affects the price of a Winnipeg to Calgary move?", "Shipment weight or volume, home size, stairs, elevators, parking, long carries, packing, storage, specialty items, season, and exact pickup and delivery addresses can all affect the final quote."],
        ["Is Winnipeg to Calgary moving pricing based on weight or volume?", "Long-distance moving estimates may be based on weight or volume depending on the shipment, route, and estimate process. Purely Canadian Movers reviews inventory details before preparing a written quote."],
        ["Can packing or storage be included with a Winnipeg to Calgary move?", "Yes. Packing, unpacking, supplies, short-term storage, long-term storage, and Declared Value Protection options can be included in a Winnipeg to Calgary moving estimate."],
      ],
    },
    "/calgary-to-winnipeg-movers/": {
      title: "Calgary to Winnipeg moving cost, distance, and transit time",
      intro:
        "A Calgary to Winnipeg move is approximately 1,320 km by road. Planning figures start at $2,300+ for a studio, $3,200+ for a 1-bedroom, $5,100+ for a 2-bedroom, $8,200+ for a 3-bedroom, and $12,000+ for a 4+ bedroom home, depending on shipment weight or volume, pickup access, delivery access, packing, storage, timing, and Declared Value Protection.",
      highlights: [
        ["Route distance", "Calgary to Winnipeg is about 1,320 km by road, depending on the exact pickup and delivery addresses."],
        ["Typical transit", "Calgary to Winnipeg long-distance moves are commonly planned around a 3–11 day transit window, depending on shipment size, route planning, consolidation, scheduling, and access."],
        ["Trust proof", "Family-owned since 1991, BBB Accredited, Great Canadian Van Lines agent support, Declared Value Protection options, and direct moving accountability."],
      ],
      links: [
        ["Full Moving Cost Guide", "/long-distance-moving-cost-canada/"],
        ["Calgary Long-Distance Movers", "/calgary-long-distance-movers/"],
        ["Long-Distance Moving", "/long-distance/"],
        ["Packing Services", "/packing/"],
        ["Storage Services", "/storage/"],
        ["Declared Value Protection", "/valuation-coverage-protection/"],
        ["Great Canadian Van Lines Agent", "/great-canadian-vanlines-agent/"],
        ["Get a Calgary to Winnipeg Estimate", "/contact/"],
      ],
      faqs: [
        ["How much does it cost to move from Calgary to Winnipeg?", "Planning figures for Calgary to Winnipeg start at $2,300+ for a studio, $3,200+ for a 1-bedroom, $5,100+ for a 2-bedroom, $8,200+ for a 3-bedroom, and $12,000+ for a 4+ bedroom home. Final cost depends on weight or volume, access, packing, storage, timing, and Declared Value Protection."],
        ["How long does a Calgary to Winnipeg move take?", "A typical Calgary to Winnipeg moving transit window is about 3–11 days, depending on shipment size, scheduling, route planning, consolidation, weather, and access at pickup and delivery."],
        ["What affects the price of a Calgary to Winnipeg move?", "Shipment weight or volume, home size, stairs, elevators, parking, long carries, packing, storage, specialty items, season, and exact pickup and delivery addresses can all affect the final quote."],
        ["Is Calgary to Winnipeg moving pricing based on weight or volume?", "Long-distance moving estimates may be based on weight or volume depending on the shipment, route, and estimate process. Purely Canadian Movers reviews inventory details before preparing a written quote."],
        ["Can packing or storage be included with a Calgary to Winnipeg move?", "Yes. Packing, unpacking, supplies, short-term storage, long-term storage, and Declared Value Protection options can be included in a Calgary to Winnipeg moving estimate."],
      ],
    },
    "/montreal-to-vancouver-movers/": {
      title: "Montreal to Vancouver moving cost, prices, and transit time",
      intro:
        "A Montreal to Vancouver move typically ranges from about $2,500 for a small shipment to $15,000+ for a larger home. Many 1-2 bedroom Montreal to Vancouver moves are estimated around $4,700-$6,400, depending on shipment weight or volume, pickup access, delivery access, packing, storage, timing, and valuation coverage.",
      highlights: [
        ["Route cost factors", "Final price depends on weight or volume, Montreal pickup access, Vancouver delivery access, stairs, elevators, long carries, packing, storage, season, and specialty items."],
        ["Typical transit", "Montreal to Vancouver long-distance moves are commonly planned around a 10-22 day transit window, depending on shipment size, route planning, consolidation, scheduling, and access."],
        ["Trust proof", "Family-owned since 1991, BBB Accredited, Great Canadian Van Lines agent support, valuation coverage options, and direct moving accountability."],
      ],
      links: [
        ["Full Moving Cost Guide", "/long-distance-moving-cost-canada/"],
        ["Montreal Long-Distance Movers", "/long-distance-movers-montreal/"],
        ["Vancouver Long-Distance Movers", "/vancouver-long-distance-movers/"],
        ["Long-Distance Moving", "/long-distance/"],
        ["Packing Services", "/packing/"],
        ["Storage Services", "/storage/"],
        ["Valuation Coverage", "/valuation-coverage-protection/"],
        ["Great Canadian Van Lines Agent", "/great-canadian-vanlines-agent/"],
        ["Get a Montreal to Vancouver Estimate", "/contact/"],
      ],
      faqs: [
        ["How much does it cost to move from Montreal to Vancouver?", "A Montreal to Vancouver move is commonly estimated from about $2,500 for a small shipment to $15,000+ for a larger home. A 1-2 bedroom move is often estimated around $4,700-$6,400. Final cost depends on weight or volume, access, packing, storage, timing, and valuation coverage."],
        ["How long does a Montreal to Vancouver move take?", "A typical Montreal to Vancouver moving transit window is about 10-22 days, depending on shipment size, scheduling, route planning, consolidation, weather, and access at pickup and delivery."],
        ["What affects the price of a Montreal to Vancouver move?", "Shipment weight or volume, home size, stairs, elevators, parking, long carries, packing, storage, specialty items, season, and exact pickup and delivery addresses can all affect the final quote."],
        ["Is Montreal to Vancouver moving pricing based on weight or volume?", "Long-distance moving estimates may be based on weight or volume depending on the shipment, route, and estimate process. Purely Canadian Movers reviews inventory details before preparing a written quote."],
        ["Can packing or storage be included with a Montreal to Vancouver move?", "Yes. Packing, unpacking, supplies, short-term storage, long-term storage, and valuation coverage options can be included in a Montreal to Vancouver moving estimate."],
      ],
    },
    "/montreal-to-edmonton-movers/": {
      title: "Montreal to Edmonton moving cost, prices, and transit time",
      intro:
        "A Montreal to Edmonton move typically ranges from about $2,500+ for a studio to $15,000+ for a 4+ bedroom home, depending on shipment weight or volume, pickup access, delivery access, packing, storage, timing, and valuation coverage.",
      highlights: [
        ["Route cost factors", "Final price depends on weight or volume, Montreal pickup access, Edmonton delivery access, stairs, elevators, long carries, packing, storage, season, and specialty items."],
        ["Typical transit", "Montreal to Edmonton long-distance moves are commonly planned around a 7–19 day transit window, depending on shipment size, route planning, consolidation, scheduling, and access."],
        ["Trust proof", "Family-owned since 1991, BBB Accredited, Great Canadian Van Lines agent support, valuation coverage options, and direct moving accountability."],
      ],
      links: [
        ["Full Moving Cost Guide", "/long-distance-moving-cost-canada/"],
        ["Montreal Long-Distance Movers", "/long-distance-movers-montreal/"],
        ["Edmonton Long-Distance Movers", "/edmonton-long-distance-movers/"],
        ["Long-Distance Moving", "/long-distance/"],
        ["Packing Services", "/packing/"],
        ["Storage Services", "/storage/"],
        ["Valuation Coverage", "/valuation-coverage-protection/"],
        ["Great Canadian Van Lines Agent", "/great-canadian-vanlines-agent/"],
        ["Get a Montreal to Edmonton Estimate", "/contact/"],
      ],
      faqs: [
        ["How much does it cost to move from Montreal to Edmonton?", "A Montreal to Edmonton move is commonly estimated from about $2,500+ for a studio to $15,000+ for a 4+ bedroom home. Final cost depends on weight or volume, access, packing, storage, timing, and valuation coverage."],
        ["How long does a Montreal to Edmonton move take?", "A typical Montreal to Edmonton moving transit window is about 7–19 days, depending on shipment size, scheduling, route planning, consolidation, weather, and access at pickup and delivery."],
        ["What affects the price of a Montreal to Edmonton move?", "Shipment weight or volume, home size, stairs, elevators, parking, long carries, packing, storage, specialty items, season, and exact pickup and delivery addresses can all affect the final quote."],
        ["Is Montreal to Edmonton moving pricing based on weight or volume?", "Long-distance moving estimates may be based on weight or volume depending on the shipment, route, and estimate process. Purely Canadian Movers reviews inventory details before preparing a written quote."],
        ["Can packing or storage be included with a Montreal to Edmonton move?", "Yes. Packing, unpacking, supplies, short-term storage, long-term storage, and valuation coverage options can be included in a Montreal to Edmonton moving estimate."],
      ],
    },
    "/ottawa-to-vancouver-movers/": {
      title: "Ottawa to Vancouver moving cost, prices, and transit time",
      intro:
        "An Ottawa to Vancouver move typically ranges from $2,500+ for a studio or small shipment to $15,000+ for a 4+ bedroom home. Many 1-2 bedroom Ottawa to Vancouver moves are estimated around $4,700-$6,500+, depending on shipment weight or volume, pickup access, delivery access, packing, storage, timing, and valuation coverage.",
      highlights: [
        ["Route cost factors", "Final price depends on weight or volume, Ottawa pickup access, Vancouver delivery access, stairs, elevators, long carries, packing, storage, season, and specialty items."],
        ["Typical transit", "Ottawa to Vancouver long-distance moves are commonly planned around an 11–22 day transit window, depending on shipment size, route planning, consolidation, scheduling, and access."],
        ["Trust proof", "Family-owned since 1991, BBB Accredited, Great Canadian Van Lines agent support, valuation coverage options, and direct moving accountability."],
      ],
      links: [
        ["Full Moving Cost Guide", "/long-distance-moving-cost-canada/"],
        ["Ottawa Long-Distance Movers", "/long-distance-movers-ottawa/"],
        ["Vancouver Long-Distance Movers", "/vancouver-long-distance-movers/"],
        ["Long-Distance Moving", "/long-distance/"],
        ["Packing Services", "/packing/"],
        ["Storage Services", "/storage/"],
        ["Valuation Coverage", "/valuation-coverage-protection/"],
        ["Great Canadian Van Lines Agent", "/great-canadian-vanlines-agent/"],
        ["Get an Ottawa to Vancouver Estimate", "/contact/"],
      ],
      faqs: [
        ["How much does it cost to move from Ottawa to Vancouver?", "An Ottawa to Vancouver move is commonly estimated from $2,500+ for a studio or small shipment to $15,000+ for a 4+ bedroom home. A 1-2 bedroom move is often estimated around $4,700-$6,500+. Final cost depends on weight or volume, access, packing, storage, timing, and valuation coverage."],
        ["How long does an Ottawa to Vancouver move take?", "A typical Ottawa to Vancouver moving transit window is about 11–22 days, depending on shipment size, scheduling, route planning, consolidation, weather, and access at pickup and delivery."],
        ["What affects the price of an Ottawa to Vancouver move?", "Shipment weight or volume, home size, stairs, elevators, parking, long carries, packing, storage, specialty items, season, and exact pickup and delivery addresses can all affect the final quote."],
        ["Is Ottawa to Vancouver moving pricing based on weight or volume?", "Long-distance moving estimates may be based on weight or volume depending on the shipment, route, and estimate process. Purely Canadian Movers reviews inventory details before preparing a written quote."],
        ["Can packing or storage be included with an Ottawa to Vancouver move?", "Yes. Packing, unpacking, supplies, short-term storage, long-term storage, and valuation coverage options can be included in an Ottawa to Vancouver moving estimate."],
      ],
    },
    "/port-moody/": {
      title: "Port Moody moving resources",
      intro:
        "Purely Canadian Movers serves Port Moody from our nearby Coquitlam home base as part of the core Tri-Cities local moving area. We handle local and long-distance moves, packing, and storage for Port Moody homes and buildings.",
      highlights: [
        ["Port Moody buildings and homes", "Condo and apartment moves in Port Moody Centre, Suter Brook Village, and Newport Village, plus townhouse and house moves in Heritage Mountain, Heritage Woods, College Park, Glenayre, Pleasantside, and the Ioco/north-shore area."],
        ["Practical access planning", "Elevator bookings, underground parking, loading access, reserved move-in or move-out windows where applicable, hills, driveways, and building requirements are reviewed as part of the move plan."],
        ["Direct local moving accountability", "Family-owned since 1991, based in Coquitlam, with local moves handled by our own trained crews. Trusted by thousands of families and BBB Accredited."],
      ],
      sections: [
        {
          title: "Common Port Moody moves",
          body: "Port Moody customers commonly move within the Tri-Cities or to nearby Lower Mainland communities, as well as across Canada.",
          bullets: [
            "Port Moody to Coquitlam or Port Coquitlam for local household moves.",
            "Port Moody to Burnaby or Vancouver for apartments, condos, townhouses, and houses.",
            "Port Moody to Maple Ridge or Pitt Meadows for moves to nearby eastern communities.",
            "Long-distance moves from Port Moody across Canada with route planning, packing, storage, and written estimates.",
          ],
        },
      ],
      links: [
        ["Coquitlam Movers", "/coquitlam/"],
        ["Port Coquitlam Movers", "/port-coquitlam/"],
        ["Local Moving", "/local/"],
        ["Long-Distance Moving", "/long-distance/"],
        ["Packing Services", "/packing/"],
        ["Storage Services", "/storage/"],
        ["Company Proof", "/company-proof/"],
        ["Testimonials", "/testimonials/"],
        ["Moving Cost Guide", "/long-distance-moving-cost-canada/"],
        ["Get a Free Estimate", "/contact/"],
      ],
      faqs: [
        ["How much do movers cost in Port Moody?", "Port Moody local moving prices are quoted based on crew size, time, home size, access, stairs or elevators, packing, storage, and the amount being moved. A written estimate is the best way to price your move accurately."],
        ["Is Purely Canadian Movers located in Port Moody?", "Purely Canadian Movers is based nearby in Coquitlam, BC. Port Moody is part of our core Tri-Cities local moving service area."],
        ["Do you provide local moving within Port Moody?", "Yes. We provide local moving within Port Moody and between Port Moody, Coquitlam, Port Coquitlam, and nearby Lower Mainland communities."],
        ["Do you move condos and apartments in Port Moody?", "Yes. We move condos and apartments in Port Moody, including planning for elevator bookings, underground parking, loading access, and building move windows where applicable."],
        ["Do you handle townhouses and houses in Heritage Woods and Heritage Mountain?", "Yes. We handle townhouse and house moves in Heritage Woods and Heritage Mountain, with access planning for hills, driveways, and larger household moves."],
        ["Do you move between Port Moody and Coquitlam or Port Coquitlam?", "Yes. Port Moody to Coquitlam and Port Coquitlam moves are common local Tri-Cities moves, and we can plan the crew, timing, access, and household size for the route."],
        ["Do you provide packing and storage?", "Yes. Packing, unpacking, and short- or long-term storage can be included in a Port Moody moving plan when needed."],
        ["Do you provide long-distance moving from Port Moody?", "Yes. We coordinate long-distance and cross-Canada moves from Port Moody with route planning, written estimates, packing, storage, and Great Canadian Van Lines agent-network support."],
        ["Do you use subcontractors?", "No. Local Port Moody moves are handled by Purely Canadian Movers’ own trained crews. Long-distance moves are coordinated through our Great Canadian Van Lines agent network, with direct accountability and no broker-style handoff to unknown movers."],
      ],
    },
    "/local-movers-white-rock-bc/": {
      title: "White Rock local movers for condos, houses, seniors moves, and careful access planning",
      intro:
        "Purely Canadian Movers helps White Rock residents plan local moves, seniors moves, condo moves, packing, storage, and long-distance relocation. This page reinforces White Rock intent with service details, nearby-area links, and quote-focused answers.",
      highlights: [
        ["White Rock move scenarios", "Condos, apartments, detached homes, seniors downsizing moves, furniture-only moves, packing-supported moves, and storage-assisted moves."],
        ["Access and neighbourhood notes", "White Rock beach-area streets, hills, parking limits, condo elevators, strata rules, Marine Drive access, and nearby South Surrey communities often need advance planning."],
        ["Trust proof", "Family-owned since 1991, BBB Accredited, no subcontractors, valuation coverage options, and Great Canadian Van Lines agent support."],
      ],
      links: [
        ["White Rock Movers", "/white-rock/"],
        ["Surrey Movers", "/surrey/"],
        ["Local Moving", "/local/"],
        ["Packing Services", "/packing/"],
        ["Storage Services", "/storage/"],
        ["Long-Distance Moving", "/long-distance/"],
      ],
      faqs: [
        ["Do you provide local movers in White Rock?", "Yes. Purely Canadian Movers handles local White Rock moves for condos, apartments, detached homes, seniors moves, office moves, and furniture-only moves."],
        ["Can you help with White Rock condo and strata moves?", "Yes. We help plan elevator bookings, loading access, parking, strata requirements, and timing for White Rock condo and apartment moves."],
        ["Do you serve South Surrey and nearby areas?", "Yes. We serve White Rock, South Surrey, Surrey, Delta, Langley, and the wider Lower Mainland."],
        ["How much do White Rock movers cost?", "Local moving cost depends on crew size, truck time, access, stairs, elevators, packing, storage, travel time, and the amount being moved. A written estimate is the best way to price the move accurately."],
        ["Do you use subcontractors for White Rock moves?", "No. Purely Canadian Movers focuses on direct moving accountability and does not subcontract moves."],
      ],
    },
    "/white-rock/": {
      title: "White Rock movers and nearby South Surrey moving services",
      intro:
        "This White Rock hub supports the local moving page and points customers toward the most relevant services for condos, homes, seniors moves, packing, storage, and long-distance relocation.",
      highlights: [
        ["Best next page", "Customers looking for a local household move should visit the local movers in White Rock page for the strongest service match."],
        ["Nearby coverage", "White Rock, South Surrey, Ocean Park, Crescent Beach, Morgan Creek, Surrey, Delta, and Langley."],
        ["Service proof", "Family-owned since 1991, BBB Accredited, no subcontractors, valuation coverage options, and direct moving support."],
      ],
      links: [
        ["Local Movers in White Rock", "/local-movers-white-rock-bc/"],
        ["Surrey Movers", "/surrey/"],
        ["Packing Services", "/packing/"],
        ["Storage Services", "/storage/"],
        ["Long-Distance Moving", "/long-distance/"],
        ["Contact for Estimate", "/contact/"],
      ],
      faqs: [
        ["Which White Rock moving page should I use?", "For a local household move, use the local movers in White Rock page. For a broader overview, use this White Rock city hub."],
        ["Can I get packing and storage with my White Rock move?", "Yes. Packing support and storage options can be included with a White Rock moving estimate."],
        ["Do you handle seniors moves in White Rock?", "Yes. Purely Canadian Movers can help with White Rock seniors moves, downsizing, packing, furniture moves, and storage-supported transitions."],
      ],
    },
    "/testimonials/": {
      title: "Customer reviews and trust signals for Metro Vancouver movers",
      intro:
        "Customer feedback is useful, but it should be supported by verifiable trust signals. This page now helps visitors evaluate Purely Canadian Movers through service-area proof, direct accountability, and clear next steps before requesting a moving estimate.",
      highlights: [
        ["How to compare reviews", "Look for details about route, crew communication, access challenges, estimate clarity, pickup timing, delivery, and how issues were handled."],
        ["Service-area proof", "Based in Coquitlam and serving Metro Vancouver, the Lower Mainland, BC, Canada-wide routes, and international moves since 1991."],
        ["Trust proof", "Family-owned, BBB Accredited, no subcontractors, Great Canadian Van Lines agent support, and valuation coverage options for eligible moves."],
      ],
      links: [
        ["Get a Moving Estimate", "/contact/"],
        ["About the Company", "/about/"],
        ["Local Moving", "/local/"],
        ["Long-Distance Moving", "/long-distance/"],
        ["Coquitlam Movers", "/coquitlam-bc/"],
        ["Valuation Coverage", "/valuation-coverage-protection/"],
        ["Great Canadian Van Lines Agent", "/great-canadian-vanlines-agent/"],
      ],
      faqs: [
        ["Can I use testimonials to choose a mover?", "Yes, but reviews should be one part of the decision. Compare licensing, insurance, valuation coverage, written estimates, direct accountability, service area, and how the company handles communication."],
        ["Why does direct accountability matter when reading moving reviews?", "If a mover uses subcontractors or brokers, the company in the review may not be the same crew handling your move. Purely Canadian Movers focuses on direct accountability and no subcontractors."],
        ["What trust signals should I check before booking movers?", "Look for years in business, BBB accreditation, a real local address, clear contact details, valuation coverage options, written estimates, and service pages that match your move type."],
        ["Do you serve customers outside Coquitlam?", "Yes. Purely Canadian Movers serves Coquitlam, Metro Vancouver, the Lower Mainland, BC, Canada-wide routes, cross-border routes, and international moves."],
        ["Where should I go after reading customer reviews?", "Use the contact page to request a written estimate, or compare the local moving, long-distance moving, packing, storage, and valuation coverage pages for the service that fits your move."],
      ],
    },
  };

  function normalizePath() {
    var path = window.location.pathname || "/";
    if (!path.endsWith("/")) path += "/";
    return path;
  }

  function forceStaticBlogNavigation() {
    document.addEventListener("click", function (event) {
      var link = event.target.closest ? event.target.closest("a[href]") : null;
      if (!link) return;

      var href = link.getAttribute("href") || "";
      if (href !== "/blog" && href !== "/blog/") return;

      event.preventDefault();
      event.stopImmediatePropagation();
      var oppref = "";
      try {
        oppref = new URLSearchParams(window.location.search).get("oppref") || sessionStorage.getItem("pcmOpenAiOppref") || "";
      } catch (_) {
        // Leave the existing navigation behavior unchanged when storage is unavailable.
      }
      window.location.assign(oppref ? "/blog/?oppref=" + encodeURIComponent(oppref) : "/blog/");
    }, true);
  }

  function isCityOrRoutePage(path) {
    return (
      /movers|moving|coquitlam|surrey|burnaby|vancouver|calgary|edmonton|toronto|ottawa|montreal|victoria|winnipeg|halifax|langley|maple-ridge|north-vancouver|new-westminster|white-rock|port-coquitlam/i.test(
        path
      ) && !path.startsWith("/admin/")
    );
  }

  function isLongDistanceTrustPage(path) {
    return Boolean(
      ROUTE_COST_BLOCKS[path] ||
      path === "/long-distance/" ||
      path === "/cross-country-movers/" ||
      path === "/canada-usa/" ||
      /long-distance|cross-country|canada-usa|to-[a-z-]+-movers|movers-[a-z-]+-to-[a-z-]+/i.test(path)
    );
  }

  function replaceTextInElement(element, replacements) {
    if (!element) return;

    var walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, {
      acceptNode: function (node) {
        if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        if (node.parentElement && /script|style|noscript/i.test(node.parentElement.tagName)) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      },
    });

    var nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);

    nodes.forEach(function (node) {
      var value = node.nodeValue;
      replacements.forEach(function (replacement) {
        value = value.replace(replacement[0], replacement[1]);
      });
      node.nodeValue = value;
    });
  }

  function normalizeLongDistanceTrustLanguage(path) {
    if (!isLongDistanceTrustPage(path)) return;

    var root = document.getElementById("root") || document.body;
    var replacements = [
      [/Zero subcontractors\. Agents of Great Canadian Van Lines\./g, "No moving brokers or random subcontractors. Authorized Great Canadian Van Lines agent."],
      [/Zero subcontractors/g, "No moving brokers or random subcontractors"],
      [/No Subcontractors/g, "No Brokers"],
      [/no subcontractors/g, "no moving brokers or random subcontractors"],
      [/No subcontractors/g, "No moving brokers or random subcontractors"],
      [/we never use subcontractors/gi, "we do not operate like a moving broker or hand moves to unknown third-party movers"],
      [/your belongings are handled by our own trained crew from pickup to delivery\s*-\s*no strangers, no handoffs/gi, "your move is coordinated through Purely Canadian Movers and the Great Canadian Van Lines agent network, with clear documentation, valuation coverage options, and no broker-style handoffs to unknown movers"],
      [/your belongings are handled by our own trained crew from pickup to delivery\s*—\s*no strangers, no handoffs/gi, "your move is coordinated through Purely Canadian Movers and the Great Canadian Van Lines agent network, with clear documentation, valuation coverage options, and no broker-style handoffs to unknown movers"],
      [/your move is handled by our own crew\s*-\s*not a subcontractor\s*-\s*from the moment we arrive at your [^.]+?\./gi, "your move is coordinated through Purely Canadian Movers and the Great Canadian Van Lines agent network, with clear documentation, valuation coverage options, and no broker-style handoffs to unknown movers."],
      [/your move is handled by our own crew\s*—\s*not a subcontractor\s*—\s*from the moment we arrive at your [^.]+?\./gi, "your move is coordinated through Purely Canadian Movers and the Great Canadian Van Lines agent network, with clear documentation, valuation coverage options, and no broker-style handoffs to unknown movers."],
      [/Your shipment travels the ([^.]+?) corridor with our own drivers\s*-\s*no third-party handoffs\./gi, "Your shipment is coordinated through Purely Canadian Movers and the Great Canadian Van Lines agent network, with clear documentation, valuation coverage options, and no broker-style handoffs to unknown movers."],
      [/Your shipment travels the ([^.]+?) corridor with our own drivers\s*—\s*no third-party handoffs\./gi, "Your shipment is coordinated through Purely Canadian Movers and the Great Canadian Van Lines agent network, with clear documentation, valuation coverage options, and no broker-style handoffs to unknown movers."],
      [/Direct moving accountability and no moving brokers or random subcontractors/gi, "Direct accountability from estimate to delivery"],
      [/direct moving accountability and no moving brokers or random subcontractors/gi, "direct accountability from estimate to delivery"],
      [/Direct moving accountability and no subcontractors/gi, "Direct accountability from estimate to delivery"],
      [/direct moving accountability and no subcontractors/gi, "direct accountability from estimate to delivery"],
      [/valuation coverage options/gi, "Declared Value Protection options"],
      [/valuation coverage/gi, "Declared Value Protection"],
      [/Valuation Coverage/g, "Declared Value Protection"],
    ];

    if (path === "/ottawa-to-victoria-movers/") {
      replacements.push(
        [/Professional, fully insured long-distance moving from Ottawa to Vancouver Island/gi, "Professional long-distance moving from Ottawa to Vancouver Island with Declared Value Protection options"],
        [/same professional, fully insured service/gi, "the same professional service with Declared Value Protection options"],
        [/basic valuation coverage/gi, "standard carrier liability"],
        [/full-value protection options/gi, "Declared Value Protection options"],
        [/full-value protection/gi, "Declared Value Protection"],
        [/private health insurance/gi, "private health coverage"]
      );
    }

    replaceTextInElement(root, replacements);
  }

  function getConfig(path) {
    if (TARGETS[path]) return TARGETS[path];
    if (isCityOrRoutePage(path)) {
      return {
        eyebrow: "Free moving estimate",
        title: "Get a quote for this moving route.",
        body: "Share your origin, destination, home size, and preferred date so Purely Canadian Movers can help with a realistic estimate.",
      };
    }
    return null;
  }

  function createField(labelText, element) {
    var label = document.createElement("label");
    label.textContent = labelText;
    label.appendChild(element);
    return label;
  }

  function createInput(name, placeholder, type) {
    var input = document.createElement("input");
    input.name = name;
    input.placeholder = placeholder;
    input.type = type || "text";
    return input;
  }

  function createRouteDefaultInput(name, value, placeholder) {
    var input = createInput(name, placeholder);
    if (value) {
      input.value = value;
      input.setAttribute("value", value);
    }
    return input;
  }

  function cleanEstimateDetails(details) {
    var cleaned = {};
    ["from", "to", "homeSize", "moveDate", "sourcePage", "savedAt"].forEach(function (key) {
      if (details && typeof details[key] === "string" && details[key].trim()) {
        cleaned[key] = details[key].trim();
      }
    });
    return cleaned;
  }

  function hasEstimateDetails(details) {
    return !!(details && (details.from || details.to || details.homeSize || details.moveDate));
  }

  function getEstimateDetailsFromUrl() {
    var params = new URLSearchParams(window.location.search || "");
    return cleanEstimateDetails({
      from: params.get("from") || "",
      to: params.get("to") || "",
      homeSize: params.get("homeSize") || "",
      moveDate: params.get("moveDate") || "",
    });
  }

  function getSavedEstimateDetails() {
    var saved = null;
    try {
      saved = JSON.parse(sessionStorage.getItem("pcmEstimateIntent") || "{}");
    } catch (error) {
      saved = {};
    }

    return cleanEstimateDetails(Object.assign({}, saved, getEstimateDetailsFromUrl()));
  }

  function setNativeValue(field, value) {
    if (!field || !value || field.value === value) return false;

    var proto = field.tagName === "TEXTAREA" ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
    if (field.tagName === "SELECT") proto = window.HTMLSelectElement.prototype;
    var descriptor = Object.getOwnPropertyDescriptor(proto, "value");

    if (descriptor && descriptor.set) {
      descriptor.set.call(field, value);
    } else {
      field.value = value;
    }

    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }

  function labelTextFor(field) {
    var parts = [field.name, field.id, field.placeholder, field.getAttribute("aria-label")];
    var label = field.closest("label");
    if (label) parts.push(label.textContent);
    if (field.id) {
      var explicit = document.querySelector('label[for="' + CSS.escape(field.id) + '"]');
      if (explicit) parts.push(explicit.textContent);
    }
    return parts.filter(Boolean).join(" ").toLowerCase();
  }

  function findContactField(patterns, tagName) {
    var selector = tagName || "input, textarea, select";
    return Array.prototype.find.call(document.querySelectorAll(selector), function (field) {
      if (field.type === "hidden" || field.disabled || field.readOnly) return false;
      var text = labelTextFor(field);
      return patterns.some(function (pattern) {
        return pattern.test(text);
      });
    });
  }

  function estimateDetailsText(details) {
    return [
      details.from && "Moving from: " + details.from,
      details.to && "Moving to: " + details.to,
      details.homeSize && "Home size: " + details.homeSize,
      details.moveDate && "Move date: " + details.moveDate,
    ]
      .filter(Boolean)
      .join("\n");
  }

  function prefillContactForm(details) {
    if (normalizePath() !== "/contact/" || !hasEstimateDetails(details)) return false;

    var changed = false;
    var fromField = findContactField([/\bfrom\b/, /moving from/, /origin/, /pickup/, /current address/], "input, textarea");
    var toField = findContactField([/\bto\b/, /moving to/, /destination/, /delivery/, /new address/], "input, textarea");
    var sizeField = findContactField([/home size/, /move size/, /shipment size/, /\bsize\b/, /bedroom/]);
    var dateField = findContactField([/move date/, /moving date/, /preferred date/, /\bdate\b/], "input");
    var messageField = findContactField([/message/, /comments?/, /details?/, /notes?/, /tell us/], "textarea");

    changed = setNativeValue(fromField, details.from) || changed;
    changed = setNativeValue(toField, details.to) || changed;
    changed = setNativeValue(sizeField, details.homeSize) || changed;
    changed = setNativeValue(dateField, details.moveDate) || changed;

    if (messageField) {
      var summaryText = estimateDetailsText(details);
      if (summaryText && !messageField.value.includes(summaryText)) {
        var nextValue = messageField.value ? messageField.value + "\n\n" + summaryText : summaryText;
        changed = setNativeValue(messageField, nextValue) || changed;
      }
    }

    var form = (fromField || toField || sizeField || dateField || messageField || document.querySelector("form"))?.closest("form") || document.querySelector("form");
    if (form && !form.querySelector('input[name="estimateDetails"]')) {
      var hidden = document.createElement("input");
      hidden.type = "hidden";
      hidden.name = "estimateDetails";
      hidden.value = estimateDetailsText(details);
      form.appendChild(hidden);
      changed = true;
    }

    return changed;
  }

  function createSizeSelect() {
    var select = document.createElement("select");
    select.name = "homeSize";
    [
      ["", "Select size"],
      ["Studio / small apartment", "Studio / small apartment"],
      ["1 bedroom", "1 bedroom"],
      ["2 bedroom", "2 bedroom"],
      ["3 bedroom", "3 bedroom"],
      ["4+ bedroom", "4+ bedroom"],
      ["Office / commercial", "Office / commercial"],
    ].forEach(function (optionData) {
      var option = document.createElement("option");
      option.value = optionData[0];
      option.textContent = optionData[1];
      select.appendChild(option);
    });
    return select;
  }

  function saveEstimateIntent(form) {
    var data = new FormData(form);
    var details = cleanEstimateDetails({
      from: data.get("from") || "",
      to: data.get("to") || "",
      homeSize: data.get("homeSize") || "",
      moveDate: data.get("moveDate") || "",
      sourcePage: window.location.pathname,
      savedAt: new Date().toISOString(),
    });
    try {
      sessionStorage.setItem("pcmEstimateIntent", JSON.stringify(details));
    } catch (error) {
      // Ignore storage errors; the contact page remains available.
    }
  }

  function removeBlankEstimateFields(form) {
    Array.prototype.forEach.call(form.querySelectorAll("input, select"), function (field) {
      if (!field.value || !field.value.trim()) {
        field.disabled = true;
      }
    });
  }

  // Listener state is deliberately not serialized into prerendered markup.
  var boundEstimateForms = new WeakSet();
  var homepageEstimateIsland = null;

  function bindEstimateForm(form) {
    if (!form || boundEstimateForms.has(form)) return;
    boundEstimateForms.add(form);
    form.addEventListener("submit", function () {
      saveEstimateIntent(form);
      removeBlankEstimateFields(form);
    });
  }

  function adoptHomepageEstimateIsland(panel) {
    var root = document.getElementById("root");
    var form = panel && panel.querySelector("form.pcm-estimate-form");
    if (!root || !panel || root.contains(panel) || !form ||
        form.getAttribute("action") !== CONTACT_URL ||
        !["from", "to", "homeSize", "moveDate"].every(function (name) {
          return Boolean(form.querySelector('[name="' + name + '"]'));
        })) throw new Error("Invalid homepage estimate island ownership");
    bindEstimateForm(form);
    return true;
  }

  function syncHomepageEstimateIsland() {
    var root = document.getElementById("root");
    if (!root) return;
    if (normalizePath() !== "/") {
      // Keep the same form in memory for Back/forward, but never display it on another route.
      if (homepageEstimateIsland && homepageEstimateIsland.isConnected) homepageEstimateIsland.remove();
      return;
    }
    if (!homepageEstimateIsland) {
      // A client-side arrival from a different entry document has no initial homepage island.
      homepageEstimateIsland = createLeadPanel(TARGETS["/"]);
      homepageEstimateIsland.setAttribute("data-pcm-homepage-estimate-island", "true");
    }
    if (!homepageEstimateIsland.isConnected) root.parentNode.insertBefore(homepageEstimateIsland, root);
    adoptHomepageEstimateIsland(homepageEstimateIsland);
    // Only on the homepage: remove a legacy runtime panel retained from a previous React route.
    Array.prototype.forEach.call(root.querySelectorAll(".pcm-lead-panel"), function (panel) {
      panel.remove();
    });
  }

  function installHomepageEstimateIslandLifecycle() {
    homepageEstimateIsland = document.querySelector('[data-pcm-homepage-estimate-island="true"]');
    syncHomepageEstimateIsland();
    ["pushState", "replaceState", "popstate"].forEach(function (eventName) {
      window.addEventListener(eventName, syncHomepageEstimateIsland);
    });
  }

  function createLeadPanel(config) {
    var section = document.createElement("section");
    section.className = "pcm-lead-boost pcm-lead-panel";
    section.setAttribute("aria-label", "Free moving estimate");

    var leadHeadingTag = window.location.pathname === "/" ? "h3" : "h2";
    section.innerHTML =
      '<div class="pcm-lead-panel__inner">' +
      '<div>' +
      '<div class="pcm-lead-panel__eyebrow"></div>' +
      "<" + leadHeadingTag + "></" + leadHeadingTag + ">" +
      "<p></p>" +
      '<div class="pcm-trust-row">' +
      "<span>Family-owned since 1991</span>" +
      "<span>Coquitlam office</span>" +
      "<span>BBB Accredited business</span>" +
      "<span>No brokers or subcontractors</span>" +
      "<span>Declared Value Protection available</span>" +
      "<span>Great Canadian Van Lines agent</span>" +
      "</div>" +
      "</div>" +
      '<form class="pcm-estimate-form" action="' +
      CONTACT_URL +
      '" method="get">' +
      "</form>" +
      "</div>";

    section.querySelector(".pcm-lead-panel__eyebrow").textContent = config.eyebrow;
    section.querySelector(leadHeadingTag).textContent = config.title;
    section.querySelector("p").textContent = config.body;

    var form = section.querySelector("form");
    var mobileStart = document.createElement("div");
    mobileStart.className = "pcm-mobile-form-start";
    mobileStart.textContent = "Begin here";
    form.appendChild(mobileStart);

    var routeDefaults = getRouteFormDefaults(normalizePath());
    form.appendChild(createField("Moving from", createRouteDefaultInput("from", routeDefaults.from, routeDefaults.fromPlaceholder)));
    form.appendChild(createField("Moving to", createRouteDefaultInput("to", routeDefaults.to, routeDefaults.toPlaceholder)));
    form.appendChild(createField("Home size", createSizeSelect()));
    form.appendChild(createField("Move date", createInput("moveDate", "", "date")));

    var buttonRow = document.createElement("div");
    buttonRow.className = "pcm-button-row";
    buttonRow.innerHTML =
      '<button class="pcm-primary-button" type="submit">Continue Estimate</button>' +
      '<a class="pcm-secondary-button" href="' +
      PHONE_LINK +
      '">Call ' +
      PHONE_DISPLAY +
      "</a>";
    form.appendChild(buttonRow);

    var reassurance = document.createElement("div");
    reassurance.className = "pcm-estimate-reassurance";
    reassurance.textContent = "No spam. No pressure. Just your moving estimate. Questions? Call Purely Canadian Movers: 1-877-485-6683";
    form.appendChild(reassurance);

    form.appendChild(createEstimateBonus());

    var trustNote = document.createElement("div");
    trustNote.className = "pcm-estimate-trust-note";
    trustNote.innerHTML =
      '<strong>Verified company details:</strong> Unit 16-91 Golden Dr., Coquitlam, BC · Local phone <a href="tel:16045227222">604-522-7222</a> · Direct mover since 1991';
    form.appendChild(trustNote);

    bindEstimateForm(form);

    return section;
  }

  function createEstimateBonus() {
    var bonus = document.createElement("div");
    bonus.className = "pcm-estimate-bonus";
    bonus.innerHTML =
      '<span class="pcm-estimate-bonus__icon" aria-hidden="true">$</span>' +
      "<div>" +
      '<strong>Online estimate bonus: save at least $100</strong><span class="pcm-estimate-bonus__deadline">Book before December 31, 2026</span>' +
      "<span>Complete an online estimate and book your move with Purely Canadian Movers. Discount confirmed with your written estimate.</span>" +
      "</div>";
    return bonus;
  }

  function normalizeTorontoMontrealQuotePanel(path) {
    var route = {
      "/toronto-to-montreal-movers/": {
        title: "Get a Toronto to Montreal quote.",
        body: "Planning a long-distance move from Toronto, ON to Montreal, QC? Purely Canadian Movers can help you compare realistic pricing, transit timing, packing, storage, Declared Value Protection options, and written estimate details before moving day.",
        defaults: ["Toronto, ON", "Montreal, QC"],
      },
      "/montreal-to-toronto-movers/": {
        title: "Get a Montreal to Toronto quote.",
        body: "Planning a long-distance move from Montreal, QC to Toronto, ON? Purely Canadian Movers can help you compare realistic pricing, transit timing, packing, storage, Declared Value Protection options, and written estimate details before moving day.",
        defaults: ["Montreal, QC", "Toronto, ON"],
      },
    }[path];
    if (!route) return true;

    var panel = document.querySelector(".pcm-lead-panel, .pcm-top-estimate-wrap");
    if (!panel) return false;
    var intro = panel.querySelector(".pcm-lead-panel__inner > div:first-child, .pcm-top-estimate__intro");
    if (!intro) return false;

    var eyebrow = intro.querySelector(".pcm-lead-panel__eyebrow, .pcm-kicker");
    if (eyebrow) eyebrow.textContent = "FREE MOVING ESTIMATE";
    var heading = intro.querySelector("h2");
    if (heading) heading.textContent = route.title;
    var body = intro.querySelector(":scope > p") || intro.querySelector("p");
    if (body) body.textContent = route.body;

    var trust = intro.querySelector(".pcm-trust-row, .pcm-pills");
    if (trust) {
      var labels = [
        "Family-owned since 1991",
        "Coquitlam office",
        "BBB Accredited business",
        "No brokers or subcontractors",
        "Declared Value Protection",
        "Great Canadian Van Lines agent",
      ];
      labels.forEach(function (label, index) {
        var pill = trust.children[index];
        if (!pill) {
          pill = document.createElement("span");
          trust.appendChild(pill);
        }
        pill.textContent = label;
      });
      while (trust.children.length > labels.length) trust.removeChild(trust.lastElementChild);
    }

    var form = panel.querySelector("form");
    if (form) {
      ["from", "to"].forEach(function (name, index) {
        var input = form.querySelector('input[name="' + name + '"]');
        if (!input) return;
        input.value = route.defaults[index];
        input.setAttribute("value", route.defaults[index]);
        input.removeAttribute("placeholder");
      });
    }

    replaceTextInElement(document.getElementById("root") || document.body, [
      [/valuation coverage options/gi, "Declared Value Protection options"],
      [/valuation coverage/gi, "Declared Value Protection"],
      [/fully insured/gi, "with Declared Value Protection options"],
    ]);
    return true;
  }

  function normalizeOttawaVictoriaQuotePanel(path) {
    if (path !== "/ottawa-to-victoria-movers/") return false;

    var root = document.getElementById("root");
    var panel = root && (root.querySelector(":scope > .pcm-lead-panel") || root.querySelector(":scope > .pcm-top-estimate-wrap"));
    var inner = panel && (panel.querySelector(".pcm-lead-panel__inner") || panel.querySelector(".pcm-top-estimate"));
    var intro = inner && (inner.querySelector(":scope > div:first-child") || inner.querySelector(".pcm-top-estimate__intro"));
    var form = inner && inner.querySelector("form");
    if (!panel || !inner || !intro || !form) return false;

    panel.className = "pcm-top-estimate-wrap pcm-lead-boost";
    panel.setAttribute("aria-label", "Moving estimate");
    inner.className = "pcm-top-estimate";
    intro.className = "pcm-top-estimate__intro";

    var eyebrow = intro.querySelector(".pcm-lead-panel__eyebrow, .pcm-kicker");
    if (eyebrow) {
      eyebrow.className = "pcm-kicker";
      eyebrow.textContent = "FREE MOVING ESTIMATE";
    }
    var heading = intro.querySelector("h2");
    if (heading) heading.textContent = "Get a Ottawa to Victoria quote.";
    var introText = intro.querySelector(":scope > p");
    if (introText) {
      introText.textContent = "Planning a long-distance move from Ottawa, ON to Victoria, BC? Purely Canadian Movers can help you compare realistic pricing, transit timing, ferry logistics, packing, storage, Declared Value Protection options, and written estimate details before moving day.";
    }

    var trust = intro.querySelector(".pcm-trust-row, .pcm-pills");
    if (trust) {
      trust.className = "pcm-pills";
      [
        "Family-owned since 1991",
        "Coquitlam office",
        "BBB Accredited business",
        "Great Canadian Van Lines agent",
        "Written estimates",
        "Declared Value Protection available",
      ].forEach(function (label, index) {
        var pill = trust.children[index];
        if (!pill) {
          pill = document.createElement("span");
          trust.appendChild(pill);
        }
        pill.className = "pcm-pill";
        pill.textContent = label;
      });
      while (trust.children.length > 6) trust.removeChild(trust.lastElementChild);
    }

    form.className = "pcm-estimate pcm-lead-panel";
    var formGrid = form.querySelector(".pcm-form-grid");
    var labels = formGrid ? Array.prototype.slice.call(formGrid.children) : Array.prototype.filter.call(form.children, function (child) {
      return child.tagName === "LABEL";
    });
    if (!formGrid) {
      formGrid = document.createElement("div");
      formGrid.className = "pcm-form-grid";
      var firstLabel = labels[0];
      form.insertBefore(formGrid, firstLabel || form.firstChild);
      labels.forEach(function (label) { formGrid.appendChild(label); });
    } else {
      formGrid.className = "pcm-form-grid";
    }

    var defaults = ["Ottawa, ON", "Victoria, BC"];
    ["from", "to"].forEach(function (name, index) {
      var input = form.querySelector('input[name="' + name + '"]');
      if (!input) return;
      input.value = defaults[index];
      input.setAttribute("value", defaults[index]);
      input.removeAttribute("placeholder");
    });

    var size = form.querySelector('select[name="homeSize"]');
    if (size) {
      while (size.firstChild) size.removeChild(size.firstChild);
      [["", "Select size"], ["Studio", "Studio"], ["1 Bedroom", "1 Bedroom"], ["2 Bedrooms", "2 Bedrooms"], ["3 Bedrooms", "3 Bedrooms"], ["4+ Bedrooms", "4+ Bedrooms"]].forEach(function (optionData) {
        var option = document.createElement("option");
        option.value = optionData[0];
        option.textContent = optionData[1];
        size.appendChild(option);
      });
    }

    var buttonRow = form.querySelector(".pcm-button-row, .pcm-buttons");
    if (buttonRow) {
      buttonRow.className = "pcm-buttons";
      var primary = buttonRow.querySelector("button");
      if (primary) {
        primary.className = "pcm-button primary";
        primary.textContent = "Get Written Estimate";
      }
      var secondary = buttonRow.querySelector("a");
      if (secondary) secondary.className = "pcm-button secondary";
    }

    var reassurance = form.querySelector(".pcm-estimate-reassurance, .pcm-form-note");
    if (reassurance) {
      reassurance.className = "pcm-form-note";
      reassurance.innerHTML = "<strong>No spam. No pressure. Just your moving estimate.</strong> Questions? Call Purely Canadian Movers: 1-877-485-6683";
    }

    var bonus = form.querySelector(".pcm-estimate-bonus");
    if (bonus) {
      bonus.innerHTML = '<span class="pcm-estimate-bonus__icon" aria-hidden="true">$</span><div><strong>Online estimate bonus: save at least $100</strong><span class="pcm-estimate-bonus__deadline">Book before December 31, 2026</span><span>Complete an online estimate and book your move with Purely Canadian Movers. Discount confirmed with your written estimate.</span></div>';
    }

    var trustNote = form.querySelector(".pcm-estimate-trust-note, .pcm-verified-details");
    if (trustNote) {
      trustNote.className = "pcm-verified-details";
      trustNote.innerHTML = '<strong>Verified company details:</strong> Unit 16-91 Golden Dr., Coquitlam, BC · Local phone <a href="tel:6045227222">604-522-7222</a> · Direct mover since 1991';
    }

    if (!form.__pcmRouteQuoteSubmitBound) {
      form.__pcmRouteQuoteSubmitBound = true;
      form.addEventListener("submit", function () {
        saveEstimateIntent(form);
        removeBlankEstimateFields(form);
      });
    }
    return true;
  }

  var routeFormEditState = new WeakMap();

  function observeRouteFormEdits(form) {
    var state = routeFormEditState.get(form);
    if (state) return state;

    state = { userEdited: false, applyingDefaults: false };
    routeFormEditState.set(form, state);
    form.addEventListener(
      "input",
      function (event) {
        if (
          !state.applyingDefaults &&
          event.isTrusted &&
          event.target &&
          (event.target.name === "from" || event.target.name === "to")
        ) {
          state.userEdited = true;
        }
      },
      true
    );
    return state;
  }

  function displayedRouteValue(input) {
    return ((input && (input.value || input.placeholder)) || "").trim();
  }

  function hasKnownStaleRouteDefaults(fromInput, toInput) {
    if (displayedRouteValue(fromInput) !== "Toronto, ON" || displayedRouteValue(toInput) !== "Calgary, AB") return false;

    var staleValueAttributes =
      (fromInput.getAttribute("value") || "").trim() === "Toronto, ON" &&
      (toInput.getAttribute("value") || "").trim() === "Calgary, AB";
    var stalePlaceholders =
      (fromInput.placeholder || "").trim() === "Toronto, ON" &&
      (toInput.placeholder || "").trim() === "Calgary, AB";
    return staleValueAttributes || stalePlaceholders;
  }

  function applyRouteInputDefault(input, value, placeholder, state) {
    if (!input) return;

    state.applyingDefaults = true;
    try {
      if (input.value !== value) {
        var descriptor = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value");
        if (descriptor && descriptor.set) descriptor.set.call(input, value);
        else input.value = value;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
      }
      if (value) input.setAttribute("value", value);
      else input.removeAttribute("value");
      input.setAttribute("placeholder", placeholder);
    } finally {
      state.applyingDefaults = false;
    }
  }

  function applyMappedRouteDefaults(form, defaults) {
    var fromInput = form.querySelector('input[name="from"]');
    var toInput = form.querySelector('input[name="to"]');
    if (!fromInput || !toInput) return;

    var state = observeRouteFormEdits(form);
    if (state.userEdited) return;

    var stalePair = hasKnownStaleRouteDefaults(fromInput, toInput);
    if (stalePair) {
      applyRouteInputDefault(fromInput, defaults.from, defaults.fromPlaceholder, state);
      applyRouteInputDefault(toInput, defaults.to, defaults.toPlaceholder, state);
      return;
    }

    if (!fromInput.value && defaults.from) applyRouteInputDefault(fromInput, defaults.from, defaults.fromPlaceholder, state);
    else if (!fromInput.value) fromInput.setAttribute("placeholder", defaults.fromPlaceholder);

    if (!toInput.value && defaults.to) applyRouteInputDefault(toInput, defaults.to, defaults.toPlaceholder, state);
    else if (!toInput.value) toInput.setAttribute("placeholder", defaults.toPlaceholder);
  }

  function enhanceExistingEstimateForms() {
    var existingRouteDefaults = ROUTE_FORM_DEFAULTS[normalizePath()];

    Array.prototype.forEach.call(document.querySelectorAll("form"), function (form) {
      if (normalizePath() === "/port-moody/" && form.getAttribute("data-pcm-port-moody-defaults") !== "1") {
        var portFrom = form.querySelector('input[name="from"]');
        var portTo = form.querySelector('input[name="to"]');
        if (portFrom && (!portFrom.value || portFrom.value === "Toronto, ON")) {
          portFrom.value = "Port Moody, BC";
          portFrom.setAttribute("value", "Port Moody, BC");
          portFrom.dispatchEvent(new Event("input", { bubbles: true }));
          portFrom.dispatchEvent(new Event("change", { bubbles: true }));
        }
        if (portFrom) portFrom.removeAttribute("placeholder");
        if (portTo && (!portTo.value || portTo.value === "Calgary, AB")) {
          if (portTo.value === "Calgary, AB") {
            portTo.value = "";
            portTo.removeAttribute("value");
          }
          portTo.setAttribute("placeholder", "City or province");
        }
        form.setAttribute("data-pcm-port-moody-defaults", "1");
      }
      if (existingRouteDefaults) applyMappedRouteDefaults(form, existingRouteDefaults);
      if (form.querySelector(".pcm-estimate-bonus")) return;

      var formText = (form.textContent || "").replace(/\s+/g, " ");
      var action = form.getAttribute("action") || "";
      var looksLikeEstimateForm =
        /contact/i.test(action) ||
        /get written estimate|free moving estimate|submit estimate request|moving from|moving to/i.test(formText);

      if (!looksLikeEstimateForm) return;

      var bonus = createEstimateBonus();
      var reassurance = form.querySelector(".pcm-estimate-reassurance, .pcm-contact-form-reassurance");
      if (reassurance) {
        reassurance.insertAdjacentElement("afterend", bonus);
        return;
      }

      var trustNote = form.querySelector(".pcm-estimate-trust-note");
      if (trustNote) {
        trustNote.parentNode.insertBefore(bonus, trustNote);
        return;
      }

      form.appendChild(bonus);
    });
  }

  function createStickyCta() {
    if (document.querySelector(".pcm-sticky-cta")) return;
    var bar = document.createElement("div");
    bar.className = "pcm-lead-boost pcm-sticky-cta";
    bar.innerHTML =
      '<a class="pcm-primary-button" href="' +
      CONTACT_URL +
      '">Get Estimate</a>' +
      '<a class="pcm-secondary-button" href="' +
      PHONE_LINK +
      '">Call</a>';
    document.body.appendChild(bar);
  }

  function createBrokerComparison(path) {
    var routeLabel = path === "/calgary-to-toronto-movers/" ? "Calgary to Toronto" : "Toronto to Calgary";
    var section = document.createElement("section");
    section.className = "pcm-lead-boost pcm-broker-compare";
    section.setAttribute("aria-label", "Direct mover versus broker comparison");
    section.innerHTML =
      '<div class="pcm-broker-compare__inner">' +
      "<h2>Direct " + routeLabel + " mover, not a moving broker</h2>" +
      "<p>For a long-distance move, who coordinates your shipment matters. Purely Canadian Movers gives you direct accountability from estimate to delivery through authorized Great Canadian Van Lines agent-network support.</p>" +
      '<div class="pcm-compare-grid">' +
      '<div class="pcm-compare-column">' +
      "<h3>Purely Canadian Movers</h3>" +
      "<ul>" +
      "<li>No moving brokers or random subcontractors</li>" +
      "<li>Family-owned since 1991</li>" +
      "<li>Authorized agent of Great Canadian Van Lines</li>" +
      "<li>Clear estimate process and route-specific planning</li>" +
      "</ul>" +
      "</div>" +
      '<div class="pcm-compare-column">' +
      "<h3>Typical moving broker</h3>" +
      "<ul>" +
      "<li>May sell the job to another carrier</li>" +
      "<li>Pickup and delivery crews may change</li>" +
      "<li>Accountability can be split between companies</li>" +
      "<li>Low upfront quotes can turn into added charges</li>" +
      "</ul>" +
      "</div>" +
      "</div>" +
      "</div>";
    return section;
  }

  function createRouteCostBlock(config) {
    var section = document.createElement("section");
    section.className = "pcm-lead-boost pcm-route-cost";
    section.setAttribute("aria-label", config.aria);
    section.innerHTML =
      '<div class="pcm-route-cost__inner">' +
      '<div class="pcm-route-cost__eyebrow"></div>' +
      "<h2></h2>" +
      "<p></p>" +
      '<div class="pcm-route-cost__table-wrap"><table><thead><tr><th>Home size</th><th>Estimated cost</th><th>Notes</th><th>Typical transit</th></tr></thead><tbody></tbody></table></div>' +
      '<p class="pcm-route-cost__note"></p>' +
      '<div class="pcm-route-cost__links"></div>' +
      "</div>";

    section.querySelector(".pcm-route-cost__eyebrow").textContent = config.eyebrow;
    section.querySelector("h2").textContent = config.title;
    section.querySelector(".pcm-route-cost__inner > p").innerHTML = config.intro;
    section.querySelector(".pcm-route-cost__note").textContent = config.note;

    var tbody = section.querySelector("tbody");
    config.rows.forEach(function (row) {
      var tr = document.createElement("tr");
      row.forEach(function (cell) {
        var td = document.createElement("td");
        td.textContent = cell;
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });

    var links = section.querySelector(".pcm-route-cost__links");
    config.links.forEach(function (item) {
      var link = document.createElement("a");
      link.href = item[1];
      link.textContent = item[0];
      links.appendChild(link);
    });

    return section;
  }

  function createLocalSeoBlock(config, path) {
    var section = document.createElement("section");
    section.className = "pcm-lead-boost pcm-local-seo";
    section.setAttribute("aria-label", config.title);

    section.innerHTML =
      '<div class="pcm-local-seo__inner">' +
      "<h2></h2>" +
      "<p></p>" +
      '<div class="pcm-local-seo__cards"></div>' +
      '<div class="pcm-local-seo__guide"></div>' +
      '<div class="pcm-local-seo__links"><h2>Related moving services</h2><div></div></div>' +
      '<div class="pcm-local-seo__faqs"><h2>Frequently asked questions</h2></div>' +
      "</div>";

    section.querySelector("h2").textContent = config.title;
    section.querySelector("p").textContent = config.intro;

    var cards = section.querySelector(".pcm-local-seo__cards");
    config.highlights.forEach(function (item) {
      var card = document.createElement("article");
      card.innerHTML = "<h3></h3><p></p>";
      card.querySelector("h3").textContent = item[0];
      card.querySelector("p").textContent = item[1];
      cards.appendChild(card);
    });

    var guide = section.querySelector(".pcm-local-seo__guide");
    if (config.sections && config.sections.length) {
      config.sections.forEach(function (item) {
        var article = document.createElement("article");
        article.innerHTML = "<h2></h2><p></p><ul></ul>";
        article.querySelector("h2").textContent = item.title;
        article.querySelector("p").textContent = item.body;
        var list = article.querySelector("ul");
        item.bullets.forEach(function (bullet) {
          var li = document.createElement("li");
          li.textContent = bullet;
          list.appendChild(li);
        });
        guide.appendChild(article);
      });
    } else {
      guide.remove();
    }

    var links = section.querySelector(".pcm-local-seo__links div");
    config.links.forEach(function (item) {
      var link = document.createElement("a");
      link.href = item[1];
      link.textContent = item[0];
      links.appendChild(link);
    });

    var faqs = section.querySelector(".pcm-local-seo__faqs");
    config.faqs.forEach(function (item) {
      var detail = document.createElement("details");
      detail.innerHTML = "<summary></summary><p></p>";
      detail.querySelector("summary").textContent = item[0];
      detail.querySelector("p").textContent = item[1];
      faqs.appendChild(detail);
    });

    addFaqSchema(config, path);
    addServiceSchema(config, path);
    return section;
  }

  function ensurePortMoodyPageContent(path) {
    if (path !== "/port-moody/") return true;

    var main = document.querySelector("#root main");
    if (!main) return false;

    var hero = main.querySelector('section[data-loc="client/src/pages/cities/PortMoody.tsx:14"]');
    if (hero) {
      var heroHeading = hero.querySelector("h1");
      var heroCopy = hero.querySelector("p");
      if (heroHeading) heroHeading.textContent = "Movers in Port Moody, BC";
      if (heroCopy) {
        heroCopy.textContent =
          "Purely Canadian Movers provides local and long-distance moving services in Port Moody, BC from our nearby Coquitlam home base. Family-owned since 1991, we move apartments, condos, townhouses, and houses throughout Port Moody and the Tri-Cities, with packing and storage available.";
      }
    }

    var moving = main.querySelector('section[data-loc="client/src/pages/cities/PortMoody.tsx:34"]');
    if (moving) {
      moving.innerHTML =
        '<div class="max-w-3xl mx-auto"><h2 class="text-4xl font-serif font-bold mb-6 text-slate-900">Moving services for Port Moody homes and buildings</h2><p class="text-lg text-gray-700 mb-4">Port Moody is part of Purely Canadian Movers’ core Tri-Cities service area. From our Coquitlam base, our own trained crews plan condo and apartment moves in Port Moody Centre, Suter Brook Village, and Newport Village, including elevator bookings, underground parking, loading access, and reserved move-in or move-out windows where applicable.</p><p class="text-lg text-gray-700 mb-4">For houses and townhomes in Heritage Mountain and Heritage Woods, we plan around hills, driveways, and larger household access. We also handle established residential homes and townhouse moves in College Park and Glenayre, plus residential moves in Pleasantside and the Ioco/north-shore Port Moody area. Our team is familiar with Port Moody’s parking restrictions and building requirements.</p></div>';
    }

    var proof = main.querySelector('section[data-loc="client/src/pages/cities/PortMoody.tsx:47"]');
    if (proof) {
      proof.innerHTML =
        '<div class="max-w-3xl mx-auto"><h2 class="text-4xl font-serif font-bold mb-12 text-slate-900">Why choose Purely Canadian Movers for Port Moody?</h2><div class="grid md:grid-cols-2 gap-8"><div class="bg-white p-6 rounded-lg shadow-sm border-l-4 border-[#CC1A1A]"><h3 class="text-xl font-bold text-slate-900 mb-3">Local expertise</h3><p class="text-gray-700">Port Moody is part of our core Tri-Cities service area. PCM has operated since 1991 from nearby Coquitlam, with practical local access planning for homes and buildings.</p></div><div class="bg-white p-6 rounded-lg shadow-sm border-l-4 border-[#CC1A1A]"><h3 class="text-xl font-bold text-slate-900 mb-3">No subcontractors</h3><p class="text-gray-700">Our own trained crew handles every local move — no outsourcing, no surprises.</p></div><div class="bg-white p-6 rounded-lg shadow-sm border-l-4 border-[#CC1A1A]"><h3 class="text-xl font-bold text-slate-900 mb-3">BBB Accredited</h3><p class="text-gray-700">Trusted by thousands of families. BBB Accredited with an excellent track record.</p></div><div class="bg-white p-6 rounded-lg shadow-sm border-l-4 border-[#CC1A1A]"><h3 class="text-xl font-bold text-slate-900 mb-3">Free estimates</h3><p class="text-gray-700">Local moving quotes account for crew size, time, home size, access, packing, and storage. We explain the estimate before you book.</p></div></div></div>';
    }

    var services = main.querySelector('section[data-loc="client/src/pages/cities/PortMoody.tsx:72"]');
    if (services) {
      services.innerHTML =
        '<div class="max-w-3xl mx-auto"><h2 class="text-4xl font-serif font-bold mb-12 text-slate-900">Port Moody moving services</h2><ul class="space-y-4 text-lg text-gray-700"><li class="flex items-start gap-3"><span class="text-[#CC1A1A] font-bold">✓</span><span><strong>Local residential moving:</strong> <a href="/local/">Within Port Moody</a> and surrounding Tri-Cities areas.</span></li><li class="flex items-start gap-3"><span class="text-[#CC1A1A] font-bold">✓</span><span><strong>Condo and apartment moving:</strong> Elevator bookings, underground parking, loading access, and building move windows where applicable.</span></li><li class="flex items-start gap-3"><span class="text-[#CC1A1A] font-bold">✓</span><span><strong>Townhouse and house moving:</strong> Hillside, driveway, and larger household access planning.</span></li><li class="flex items-start gap-3"><span class="text-[#CC1A1A] font-bold">✓</span><span><strong>Office and commercial moving:</strong> Move planning for offices, equipment, and building access with <a href="/office/">commercial moving support</a>.</span></li><li class="flex items-start gap-3"><span class="text-[#CC1A1A] font-bold">✓</span><span><strong>Packing and unpacking:</strong> Full or partial packing support through our <a href="/packing/">packing service</a>.</span></li><li class="flex items-start gap-3"><span class="text-[#CC1A1A] font-bold">✓</span><span><strong>Storage:</strong> Short- and long-term storage options; see our <a href="/storage/">storage solutions</a>.</span></li><li class="flex items-start gap-3"><span class="text-[#CC1A1A] font-bold">✓</span><span><strong>Long-distance moving:</strong> Route planning and written estimates for moves from Port Moody across Canada through <a href="/long-distance/">long-distance moving</a> support.</span></li><li class="flex items-start gap-3"><span class="text-[#CC1A1A] font-bold">✓</span><span><strong>Senior moves:</strong> Careful planning for seniors and their families.</span></li></ul></div>';
    }

    var config = LOCAL_SEO_BLOCKS[path];
    var portMoodyFaqs = config && Array.isArray(config.faqs) && config.faqs.length ? config.faqs : [
      ["How much do movers cost in Port Moody?", "Port Moody local moving prices are quoted based on crew size, time, home size, access, stairs or elevators, packing, storage, and the amount being moved. A written estimate is the best way to price your move accurately."],
      ["Is Purely Canadian Movers located in Port Moody?", "Purely Canadian Movers is based nearby in Coquitlam, BC. Port Moody is part of our core Tri-Cities local moving service area."],
      ["Do you provide local moving within Port Moody?", "Yes. We provide local moving within Port Moody and between Port Moody, Coquitlam, Port Coquitlam, and nearby Lower Mainland communities."],
      ["Do you move condos and apartments in Port Moody?", "Yes. We move condos and apartments in Port Moody, including planning for elevator bookings, underground parking, loading access, and building move windows where applicable."],
      ["Do you handle townhouses and houses in Heritage Woods and Heritage Mountain?", "Yes. We handle townhouse and house moves in Heritage Woods and Heritage Mountain, with access planning for hills, driveways, and larger household moves."],
      ["Do you move between Port Moody and Coquitlam or Port Coquitlam?", "Yes. Port Moody to Coquitlam and Port Coquitlam moves are common local Tri-Cities moves, and we can plan the crew, timing, access, and household size for the route."],
      ["Do you provide packing and storage?", "Yes. Packing, unpacking, and short- or long-term storage can be included in a Port Moody moving plan when needed."],
      ["Do you provide long-distance moving from Port Moody?", "Yes. We coordinate long-distance and cross-Canada moves from Port Moody with route planning, written estimates, packing, storage, and Great Canadian Van Lines agent-network support."],
      ["Do you use subcontractors?", "No. Local Port Moody moves are handled by Purely Canadian Movers’ own trained crews. Long-distance moves are coordinated through our Great Canadian Van Lines agent network, with direct accountability and no broker-style handoff to unknown movers."],
    ];
    var faqSection = main.querySelector('section[data-pcm-port-moody-faq="1"]');
    if (faqSection && portMoodyFaqs.length) {
      faqSection.innerHTML =
        '<div class="max-w-3xl mx-auto"><h2 class="text-4xl font-serif font-bold mb-6 text-slate-900">Port Moody moving FAQ</h2><div class="space-y-4">' +
        portMoodyFaqs
          .map(function (item) {
            return '<details><summary class="font-semibold cursor-pointer">' + item[0] + '</summary><p class="text-lg text-gray-700 mt-3">' + item[1] + "</p></details>";
          })
          .join("") +
        "</div></div>";
    }

    if (!main.querySelector('[data-pcm-port-moody-supporting="1"]')) {
      var ready = main.querySelector('section[data-loc="client/src/pages/cities/PortMoody.tsx:97"]');
      if (ready) {
        ready.insertAdjacentHTML(
          "beforebegin",
          '<section data-pcm-port-moody-supporting="1" class="py-16 px-4 bg-gray-50"><div class="max-w-3xl mx-auto"><h2 class="text-4xl font-serif font-bold mb-6 text-slate-900">Common Port Moody moves</h2><p class="text-lg text-gray-700 mb-5">We help Port Moody customers move locally across the Tri-Cities and Lower Mainland, or plan a long-distance move across Canada.</p><ul class="space-y-3 text-lg text-gray-700"><li><a href="/coquitlam/" class="font-semibold text-[#CC1A1A]">Port Moody → Coquitlam</a> — a common Tri-Cities move from one nearby community to another.</li><li><a href="/port-coquitlam/" class="font-semibold text-[#CC1A1A]">Port Moody → Port Coquitlam</a> — local household moves with crew and access planning.</li><li><a href="/burnaby/" class="font-semibold text-[#CC1A1A]">Port Moody → Burnaby</a> — apartments, condos, townhouses, and houses across the Lower Mainland.</li><li><a href="/vancouver/" class="font-semibold text-[#CC1A1A]">Port Moody → Vancouver</a> — local residential moves with building or street access reviewed in advance.</li><li><a href="/maple-ridge/" class="font-semibold text-[#CC1A1A]">Port Moody → Maple Ridge</a> or <a href="/pitt-meadows/" class="font-semibold text-[#CC1A1A]">Pitt Meadows</a> — household moves between Tri-Cities and nearby eastern communities.</li><li><a href="/long-distance/" class="font-semibold text-[#CC1A1A]">Port Moody → destinations across Canada</a> — long-distance planning, packing, storage, and written estimates.</li></ul></div></section><section class="py-16 px-4 bg-white"><div class="max-w-3xl mx-auto"><h2 class="text-4xl font-serif font-bold mb-6 text-slate-900">How much do movers cost in Port Moody?</h2><p class="text-lg text-gray-700">Port Moody local moving prices are quoted based on crew size, time, home size, access, stairs or elevators, packing, storage, and the amount being moved. We do not use long-distance route pricing for local Port Moody work.</p><p class="text-lg text-gray-700 mt-4"><a href="/contact/" class="font-semibold text-[#CC1A1A]">Request a written estimate</a> or read the <a href="/long-distance-moving-cost-canada/" class="font-semibold text-[#CC1A1A]">moving cost guide</a> for general planning and long-distance route ranges.</p></div></section><section data-pcm-port-moody-faq="1" class="py-16 px-4 bg-gray-50"><div class="max-w-3xl mx-auto"><h2 class="text-4xl font-serif font-bold mb-6 text-slate-900">Port Moody moving FAQ</h2><div class="space-y-4"></div></div></section>',
        );
      }
    }

    return !faqSection || faqSection.querySelectorAll("details").length > 0;
  }

  function addFaqSchema(config, path) {
    if (document.querySelector('script[data-pcm-faq-schema="' + path + '"]')) return;
    var script = document.createElement("script");
    script.type = "application/ld+json";
    script.setAttribute("data-pcm-faq-schema", path);
    script.textContent = JSON.stringify({
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: config.faqs.map(function (item) {
        return {
          "@type": "Question",
          name: item[0],
          acceptedAnswer: {
            "@type": "Answer",
            text: item[1],
          },
        };
      }),
    });
    document.head.appendChild(script);
  }

  function addServiceSchema(config, path) {
    if (document.querySelector('script[data-pcm-service-schema="' + path + '"]')) return;
    var script = document.createElement("script");
    script.type = "application/ld+json";
    script.setAttribute("data-pcm-service-schema", path);
    script.textContent = JSON.stringify({
      "@context": "https://schema.org",
      "@type": "Service",
      name: config.title,
      serviceType: config.title,
      url: "https://purelycanadianmovers.com" + path,
      description: config.intro,
      provider: {
        "@type": "MovingCompany",
        name: "Purely Canadian Movers",
        telephone: "+1-877-485-6683",
        url: "https://purelycanadianmovers.com/",
      },
      areaServed: [
        {
          "@type": "AdministrativeArea",
          name: "British Columbia",
        },
        {
          "@type": "Country",
          name: "Canada",
        },
      ],
      availableChannel: {
        "@type": "ServiceChannel",
        serviceUrl: "https://purelycanadianmovers.com/contact/",
        servicePhone: "+1-877-485-6683",
      },
    });
    document.head.appendChild(script);
  }

  function cleanupTitle(title) {
    if (!title) return "";
    var suffix = " | Purely Canadian Movers";
    var value = String(title).replace(/\s+/g, " ").trim();
    var suffixCount = 0;
    while (value.toLowerCase().endsWith(suffix.toLowerCase())) {
      suffixCount += 1;
      value = value.slice(0, -suffix.length).trimEnd();
    }
    if (/^Purely Canadian Movers\s*\|\s*Professional Moving Company Vancouver BC Since 1991$/i.test(value)) {
      return "Vancouver Movers | Local & Long-Distance Moving";
    }
    return value && suffixCount ? value + suffix : value;
  }

  function canonicalRouteTitle(title) {
    var suffix = " | Purely Canadian Movers";
    var value = cleanupTitle(title);
    while (value.toLowerCase().endsWith(suffix.toLowerCase())) {
      value = value.slice(0, -suffix.length).trimEnd();
    }
    return value ? value + suffix : "";
  }

  function isLongDistanceRoutePath(path) {
    return /^\/[a-z0-9]+(?:-[a-z0-9]+)*-to-[a-z0-9]+(?:-[a-z0-9]+)*-movers\/$/.test(path);
  }

  function syncAuthoritativeRouteTitle() {
    var titleElement = document.querySelector("title");
    if (!titleElement) return "";
    var source = titleElement.getAttribute("data-pcm-authoritative-route-title") || document.title;
    var title = canonicalRouteTitle(source);
    if (!title) return "";
    if (document.title !== title) document.title = title;
    var fields = [
      ['meta[property="og:title"]', "property", "og:title"],
      ['meta[name="twitter:title"]', "name", "twitter:title"],
    ];
    fields.forEach(function (field) {
      var meta = document.querySelector(field[0]);
      if (!meta) {
        meta = document.createElement("meta");
        meta.setAttribute(field[1], field[2]);
        document.head.appendChild(meta);
      }
      if (meta.getAttribute("content") !== title) meta.setAttribute("content", title);
    });
    return title;
  }

  function watchAuthoritativeRouteTitle() {
    if (document.documentElement.hasAttribute("data-pcm-route-title-watch")) return;
    document.documentElement.setAttribute("data-pcm-route-title-watch", "");
    new MutationObserver(function () {
      syncAuthoritativeRouteTitle();
    }).observe(document.head, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["content"],
    });
  }

  function applyTitleOverride(path) {
    if (isLongDistanceRoutePath(path)) {
      syncAuthoritativeRouteTitle();
      watchAuthoritativeRouteTitle();
      return;
    }
    var title = TITLE_OVERRIDES[path] || cleanupTitle(document.title);
    var description = META_DESCRIPTION_OVERRIDES[path];
    if (title === document.title) title = "";
    if (!title && !description) return;

    if (title) document.title = title;
    if (description) {
      var meta = document.querySelector('meta[name="description"]');
      if (meta) meta.setAttribute("content", description);
      var ogDescription = document.querySelector('meta[property="og:description"]');
      if (ogDescription) ogDescription.setAttribute("content", description);
      var twitterDescription = document.querySelector('meta[name="twitter:description"]');
      if (twitterDescription) twitterDescription.setAttribute("content", description);
    }
    setTimeout(function () {
      if (title) document.title = title;
      if (description) {
        var delayedMeta = document.querySelector('meta[name="description"]');
        if (delayedMeta) delayedMeta.setAttribute("content", description);
      }
    }, 800);
    if (title) {
      var attempts = 0;
      var titleTimer = window.setInterval(function () {
        attempts += 1;
        document.title = title;
        if (attempts >= 8) window.clearInterval(titleTimer);
      }, 500);
    }
  }

  function enhanceRouteHeading(path) {
    var config = ROUTE_COST_BLOCKS[path];
    if (!config) return;
    var h1 = document.querySelector("h1");
    if (h1 && config.h1) {
      h1.textContent = config.h1;
    }
  }

  function createTrustProofBlock(config) {
    var section = document.createElement("section");
    section.className = "pcm-lead-boost pcm-trust-proof";
    section.innerHTML =
      '<div class="pcm-trust-proof__inner">' +
      "<h2></h2>" +
      "<p></p>" +
      '<div class="pcm-trust-proof__grid"></div>' +
      '<div class="pcm-trust-proof__links"><h3>Estimate support and related resources</h3><div></div></div>' +
      "</div>";

    section.querySelector("h2").textContent = config.title;
    section.querySelector("p").textContent = config.intro;

    var grid = section.querySelector(".pcm-trust-proof__grid");
    config.proof.forEach(function (item) {
      var article = document.createElement("article");
      article.innerHTML = "<h3></h3><p></p>";
      article.querySelector("h3").textContent = item[0];
      article.querySelector("p").textContent = item[1];
      grid.appendChild(article);
    });

    var links = section.querySelector(".pcm-trust-proof__links div");
    config.links.forEach(function (item) {
      var link = document.createElement("a");
      link.href = item[1];
      link.textContent = item[0];
      links.appendChild(link);
    });

    return section;
  }

  function pricingSummaryText() {
    return [
      "Long-Distance Moving Cost Summary (CAD)",
      "Route | Small Move | 1-2 Bedroom | 3+ Bedroom | Typical Transit",
    ]
      .concat(
        PRICING_SUMMARY_ROWS.map(function (row) {
          return row.join(" | ");
        })
      )
      .concat(["Prices are estimates in CAD. Final cost depends on shipment weight or volume, route distance, access, stairs, elevators, season, packing, storage, and specialty items."])
      .join("\n");
  }

  function pricingSummaryCsv() {
    return ["Route,Small Move,1-2 Bedroom,3+ Bedroom,Typical Transit"]
      .concat(
        PRICING_SUMMARY_ROWS.map(function (row) {
          return row
            .map(function (cell) {
              return '"' + String(cell).replace(/"/g, '""') + '"';
            })
            .join(",");
        })
      )
      .join("\n");
  }

  function createPricingSummaryBlock() {
    var section = document.createElement("section");
    section.className = "pcm-lead-boost pcm-pricing-summary";
    section.setAttribute("aria-label", "Downloadable long-distance moving cost summary");
    section.innerHTML =
      '<div class="pcm-pricing-summary__inner">' +
      '<div class="pcm-pricing-summary__header">' +
      '<div><div class="pcm-pricing-summary__eyebrow">Copy-friendly pricing summary</div><h2>Long-distance moving cost summary</h2><p>Use this quick table to compare common Canadian moving routes. Copy it for planning or download it as a CSV.</p></div>' +
      '<div class="pcm-pricing-summary__actions"><button type="button" data-action="copy">Copy summary</button><button type="button" data-action="csv">Download CSV</button></div>' +
      "</div>" +
      '<div class="pcm-pricing-summary__table-wrap"><table><thead><tr><th>Route</th><th>Small move</th><th>1-2 bedroom</th><th>3+ bedroom</th><th>Typical transit</th></tr></thead><tbody></tbody></table></div>' +
      '<p class="pcm-pricing-summary__note">Prices are estimates in CAD. Final cost depends on shipment weight or volume, route distance, access, stairs, elevators, season, packing, storage, and specialty items.</p>' +
      "</div>";

    var body = section.querySelector("tbody");
    PRICING_SUMMARY_ROWS.forEach(function (row) {
      var tr = document.createElement("tr");
      row.forEach(function (cell) {
        var td = document.createElement("td");
        td.textContent = cell;
        tr.appendChild(td);
      });
      body.appendChild(tr);
    });

    var copyButton = section.querySelector('[data-action="copy"]');
    copyButton.addEventListener("click", function () {
      navigator.clipboard.writeText(pricingSummaryText()).then(
        function () {
          copyButton.textContent = "Copied";
          window.setTimeout(function () {
            copyButton.textContent = "Copy summary";
          }, 1800);
        },
        function () {
          copyButton.textContent = "Copy failed";
          window.setTimeout(function () {
            copyButton.textContent = "Copy summary";
          }, 1800);
        }
      );
    });

    section.querySelector('[data-action="csv"]').addEventListener("click", function () {
      var blob = new Blob([pricingSummaryCsv()], { type: "text/csv;charset=utf-8" });
      var url = URL.createObjectURL(blob);
      var link = document.createElement("a");
      link.href = url;
      link.download = "purely-canadian-movers-long-distance-cost-summary.csv";
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    });

    return section;
  }

  function createCostGuideServiceAreasBlock() {
    var section = document.createElement("section");
    section.className = "pcm-lead-boost pcm-cost-service-areas";
    section.setAttribute("aria-label", "Nearby cities covered by long-distance moving cost estimates");
    section.innerHTML =
      '<div class="pcm-cost-service-areas__inner">' +
      '<div class="pcm-cost-service-areas__header">' +
      '<div class="pcm-pricing-summary__eyebrow">Nearby cities covered</div>' +
      "<h2>Do these long-distance prices apply to nearby cities?</h2>" +
      "<p>Yes. The route table gives planning ranges for major Canadian hubs, and those same ranges can help estimate moves involving nearby suburbs and surrounding communities. Final pricing still depends on shipment weight, access, stairs, elevators, packing, storage, season, and exact pickup and delivery addresses.</p>" +
      "</div>" +
      '<div class="pcm-cost-service-areas__grid"></div>' +
      '<p class="pcm-cost-service-areas__note">Use these communities as planning examples. For an accurate quote, send us the exact pickup city, delivery city, home size, access details, and any packing or storage needs.</p>' +
      "</div>";

    var grid = section.querySelector(".pcm-cost-service-areas__grid");
    COST_GUIDE_SERVICE_AREAS.forEach(function (area) {
      var card = document.createElement("article");
      card.innerHTML =
        "<h3></h3>" +
        "<p></p>" +
        '<div class="pcm-cost-service-areas__cities"></div>' +
        '<div class="pcm-cost-service-areas__links"></div>';
      card.querySelector("h3").textContent = area.title;
      card.querySelector("p").textContent = area.body;
      card.querySelector(".pcm-cost-service-areas__cities").textContent = area.cities;

      var links = card.querySelector(".pcm-cost-service-areas__links");
      area.links.forEach(function (linkData) {
        var link = document.createElement("a");
        link.href = linkData[1];
        link.textContent = linkData[0];
        links.appendChild(link);
      });
      grid.appendChild(card);
    });

    return section;
  }

  function insertCostGuideServiceAreasBlock(anchor) {
    if (document.querySelector(".pcm-cost-service-areas")) return;
    if (!anchor || !anchor.parentNode) return;
    anchor.parentNode.insertBefore(createCostGuideServiceAreasBlock(), anchor.nextSibling);
  }

  function addCostGuideIncludedLine() {
    var path = normalizePath();
    if (path !== "/long-distance-moving-cost-canada/" || document.querySelector(".pcm-cost-includes-note")) {
      return true;
    }

    var heading = Array.prototype.find.call(document.querySelectorAll("h2"), function (item) {
      return (item.textContent || "").trim() === "Long-Distance Moving Costs by Route";
    });
    if (!heading) return false;

    var intro = heading.nextElementSibling;
    if (!intro || intro.tagName !== "P") return false;

    var note = document.createElement("p");
    note.className = "pcm-cost-includes-note";
    note.textContent =
      "These estimated moving costs include in-home pickup and delivery, fuel surcharge, Declared Value Protection, and zero deductible.";
    intro.insertAdjacentElement("afterend", note);
    return true;
  }

  function addCostGuideRoutes() {
    if (normalizePath() !== "/long-distance-moving-cost-canada/") return true;

    var heading = Array.prototype.find.call(document.querySelectorAll("h2"), function (item) {
      return (item.textContent || "").trim() === "Long-Distance Moving Costs by Route";
    });
    if (!heading) return false;

    var body = heading.parentElement && heading.parentElement.querySelector("table tbody");
    var template = body && body.querySelector("tr");
    if (!body || !template) return false;

    Array.prototype.forEach.call(body.querySelectorAll("tr"), function (row) {
      if (/^(Calgary|Winnipeg) → (Winnipeg|Calgary)$/.test((row.textContent || "").replace(/s+/g, " ").trim().split("$")[0])) {
        row.remove();
      }
    });

    [
      ["Vancouver → Winnipeg", "$2,400", "$3,400", "$5,500", "$8,900", "$13,000"],
      ["Winnipeg → Vancouver", "$2,400", "$3,400", "$5,500", "$8,900", "$13,000"],
      ["Toronto → Winnipeg", "$2,400", "$3,400", "$5,500", "$9,000", "$13,000"],
      ["Winnipeg → Toronto", "$2,400", "$3,400", "$5,500", "$9,000", "$13,000"],
      ["Winnipeg → Montreal", "$2,400", "$3,400", "$5,500", "$9,000", "$13,000"],
      ["Montreal → Winnipeg", "$2,400", "$3,400", "$5,500", "$9,000", "$13,000"],
      ["Calgary → Halifax", "$2,600", "$3,900", "$6,500", "$11,000", "$16,000"],
      ["Halifax → Calgary", "$2,600", "$3,900", "$6,500", "$11,000", "$16,000"]
    ].forEach(function (route) {
      if (Array.prototype.some.call(body.querySelectorAll("tr"), function (row) {
        return (row.textContent || "").indexOf(route[0]) !== -1;
      })) {
        return;
      }

      var row = template.cloneNode(true);
      var cells = row.querySelectorAll("td");
      if (cells.length < route.length) return;
      route.forEach(function (value, index) {
        cells[index].textContent = value;
      });
      row.classList.add("pcm-cost-guide-route");
      body.appendChild(row);
    });

    ["Calgary → Winnipeg", "Winnipeg → Calgary"].forEach(function (label) {
      var matches = Array.prototype.filter.call(body.querySelectorAll("tr"), function (row) {
        return row.cells[0] && (row.cells[0].textContent || "").trim().startsWith(label);
      });
      if (matches.length > 1) {
        matches.sort(function (a, b) {
          return (b.textContent || "").length - (a.textContent || "").length;
        });
        matches.slice(1).forEach(function (row) {
          row.remove();
        });
      }
    });

    return true;
  }

  function addCostGuidePopularRouteLinks() {
    if (normalizePath() !== "/long-distance-moving-cost-canada/") return true;

    var heading = Array.prototype.find.call(document.querySelectorAll("h2"), function (item) {
      return (item.textContent || "").trim() === "Popular Moving Routes in Canada";
    });
    var section = heading && heading.closest("section");
    var body = section && section.querySelector("table tbody");
    var template = body && Array.prototype.find.call(body.querySelectorAll("tr"), function (row) {
      var label = (row.cells[0] && row.cells[0].textContent || "").trim();
      return !["Montreal → Edmonton", "Edmonton → Montreal", "Ottawa → Vancouver", "Vancouver → Ottawa"].includes(label) && row.cells[3] && row.cells[3].querySelector("a");
    });
    if (!body || !template) return false;

    Array.prototype.forEach.call(body.querySelectorAll("tr"), function (row) {
      var label = (row.cells[0] && row.cells[0].textContent || "").trim();
      if (["Montreal → Edmonton", "Edmonton → Montreal", "Ottawa → Vancouver", "Vancouver → Ottawa"].includes(label)) row.remove();
    });

    [
      ["Vancouver → Winnipeg", "2,300 km", "5–13 days", "/vancouver-to-winnipeg-movers/"],
      ["Winnipeg → Vancouver", "2,300 km", "5–13 days", "/winnipeg-to-vancouver-movers/"],
      ["Toronto → Winnipeg", "2,225 km", "4–12 days", "/toronto-to-winnipeg-movers/"],
      ["Winnipeg → Toronto", "2,225 km", "4–12 days", "/winnipeg-to-toronto-movers/"],
      ["Winnipeg → Montreal", "2,270 km", "5–13 days", "/winnipeg-to-montreal-movers/"],
      ["Montreal → Winnipeg", "2,270 km", "5–13 days", "/montreal-to-winnipeg-movers/"],
      ["Montreal → Edmonton", "3,500 km", "7–19 days", "/montreal-to-edmonton-movers/"],
      ["Edmonton → Montreal", "3,500 km", "7–19 days", "/edmonton-to-montreal-movers/"],
      ["Ottawa → Vancouver", "4,360 km", "11–22 days", "/ottawa-to-vancouver-movers/"],
      ["Vancouver → Ottawa", "4,360 km", "11–22 days", "/vancouver-to-ottawa-movers/"],
      ["Toronto → Ottawa", "~450 km", "2–5 days", "/toronto-to-ottawa-movers/"],
      ["Calgary → Winnipeg", "1,320 km", "3–11 days", "/calgary-to-winnipeg-movers/"],
      ["Winnipeg → Calgary", "1,320 km", "3–11 days", "/winnipeg-to-calgary-movers/"]
    ].forEach(function (route) {
      if (Array.prototype.some.call(body.querySelectorAll("tr"), function (row) {
        return (row.cells[0] && row.cells[0].textContent || "").trim() === route[0];
      })) return;
      var row = template.cloneNode(true);
      var cells = row.querySelectorAll("td");
      if (cells.length < 4) return;
      cells[0].textContent = route[0];
      cells[1].textContent = route[1];
      cells[2].textContent = route[2];
      var link = cells[3].querySelector("a");
      if (!link) return;
      link.href = route[3];
      var previousRow = body.querySelector("tr:last-child");
      row.classList.remove("bg-white", "bg-gray-50");
      row.classList.add(previousRow && previousRow.classList.contains("bg-gray-50") ? "bg-white" : "bg-gray-50");
      row.classList.add("pcm-cost-guide-popular-route");
      body.appendChild(row);
    });

    Array.prototype.slice.call(body.querySelectorAll("tr")).sort(function (a, b) {
      var routeA = (a.cells[0] && a.cells[0].textContent || "").trim().split(/\s*→\s*/);
      var routeB = (b.cells[0] && b.cells[0].textContent || "").trim().split(/\s*→\s*/);
      return (routeA[0] || "").localeCompare(routeB[0] || "") ||
        (routeA[1] || "").localeCompare(routeB[1] || "");
    }).forEach(function (row) {
      body.appendChild(row);
    });
    return true;
  }

  function dedupeCalgaryWinnipegCostGuideRows() {
    if (normalizePath() !== "/long-distance-moving-cost-canada/") return true;
    ["Calgary → Winnipeg", "Winnipeg → Calgary"].forEach(function (label) {
      var matches = Array.prototype.filter.call(document.querySelectorAll("table tbody tr"), function (row) {
        return row.cells[0] && (row.cells[0].textContent || "").trim().startsWith(label);
      });
      if (matches.length > 1) {
        matches.sort(function (a, b) {
          return (b.textContent || "").length - (a.textContent || "").length;
        });
        matches.slice(1).forEach(function (row) {
          row.remove();
        });
      }
    });
    return true;
  }

  function removeCostGuideBottomQuoteBlock() {
    if (normalizePath() !== "/long-distance-moving-cost-canada/") return true;

    var heading = Array.prototype.find.call(document.querySelectorAll("h2"), function (item) {
      return (item.textContent || "").replace(/\s+/g, " ").trim() === "Get a Real Long-Distance Moving Quote";
    });
    if (!heading) return false;

    var section = heading.closest("section");
    if (section) {
      section.remove();
    }
    return true;
  }

  function insertPricingSummaryBlock(path) {
    return;
  }

  function insertTrustProofBlock(path) {
    var config = TRUST_PROOF_BLOCKS[path];
    if (!config || document.querySelector(".pcm-trust-proof")) return;

    var leadPanel = document.querySelector(".pcm-lead-panel");
    var root = document.getElementById("root");
    var anchor = leadPanel || (root && root.querySelector("section"));
    if (!anchor || !anchor.parentNode) return;

    anchor.parentNode.insertBefore(createTrustProofBlock(config), anchor.nextSibling);
  }

  function enforceVancouverEdmontonTopOrder(path) {
    if (path !== "/vancouver-to-edmonton-movers/") return;
    var root = document.getElementById("root");
    var quote = document.querySelector(".pcm-lead-panel");
    var pricing = document.querySelector(".pcm-route-cost");
    var trust = document.querySelector(".pcm-trust-proof");
    var redBar = root && Array.prototype.find.call(root.children, function (child) {
      return String(child.className).indexOf("bg-[#CC1A1A]") !== -1;
    });
    var header = root && root.querySelector("header");
    var hero = root && Array.prototype.find.call(root.children, function (child) {
      return child.querySelector && child.querySelector("h1");
    });
    if (!root || !quote || !pricing || !trust || !redBar || !header || !hero) return;
    var anchor = root.firstElementChild;
    [quote, pricing, trust, redBar, header, hero].forEach(function (node) {
      var top = node;
      while (top.parentElement && top.parentElement !== root) top = top.parentElement;
      if (top !== anchor) root.insertBefore(top, anchor);
    });
    if (header.parentElement === root && hero.parentElement === root) root.insertBefore(header, hero);
  }

  function moveVictoriaOttawaPricingAfterQuote(path) {
    if (path !== "/victoria-to-ottawa-movers/" && path !== "/ottawa-to-victoria-movers/") return false;

    var root = document.getElementById("root");
    var pricing = root && root.querySelector(".pcm-route-cost");
    var quote = root && (root.querySelector(".pcm-top-estimate-wrap") || root.querySelector(".pcm-top-estimate") || root.querySelector(".pcm-lead-panel"));
    if (!root || !pricing || !quote) return false;

    var quoteBlock = quote;
    while (quoteBlock.parentElement && quoteBlock.parentElement !== root) quoteBlock = quoteBlock.parentElement;
    if (quoteBlock.parentElement !== root || pricing === quoteBlock) return false;

    if (pricing.parentElement !== root || pricing !== quoteBlock.nextElementSibling) {
      root.insertBefore(pricing, quoteBlock.nextElementSibling);
    }
    return true;
  }

  function replaceOttawaVictoriaPricing(path) {
    if (path !== "/ottawa-to-victoria-movers/") return true;
    if (document.querySelector('.pcm-route-cost[data-pcm-route="ottawa-to-victoria"]')) return true;

    var legacyHeading = Array.prototype.find.call(document.querySelectorAll("h2"), function (heading) {
      return (heading.textContent || "").replace(/\s+/g, " ").trim() === "Ottawa to Victoria/Nanaimo Moving Cost Breakdown";
    });
    var tipsHeading = Array.prototype.find.call(document.querySelectorAll("h2"), function (heading) {
      return (heading.textContent || "").replace(/\s+/g, " ").trim() === "Moving Tips for Your Vancouver Island Arrival";
    });
    if (!legacyHeading || !tipsHeading || legacyHeading.parentNode !== tipsHeading.parentNode) return false;

    var pricing = createRouteCostBlock(ROUTE_COST_BLOCKS[path]);
    pricing.setAttribute("data-pcm-route", "ottawa-to-victoria");

    var node = legacyHeading;
    while (node && node !== tipsHeading) {
      var next = node.nextElementSibling;
      node.remove();
      node = next;
    }
    tipsHeading.parentNode.insertBefore(pricing, tipsHeading);
    return true;
  }

  function insertLocalSeoBlock(path) {
    if (path === "/montreal-to-edmonton-movers/") return;
    var config = LOCAL_SEO_BLOCKS[path];
    if (!config || document.querySelector(".pcm-local-seo")) return;
    var leadPanel = document.querySelector(".pcm-lead-panel");
    if (!leadPanel || !leadPanel.parentNode) return;
    leadPanel.parentNode.insertBefore(createLocalSeoBlock(config, path), leadPanel.nextSibling);
  }

  function insertBrokerComparison(path) {
    if (!["/toronto-to-calgary-movers/", "/calgary-to-toronto-movers/"].includes(path) || document.querySelector(".pcm-broker-compare")) {
      return;
    }

    var leadPanel = document.querySelector(".pcm-lead-panel");
    var routeCost = document.querySelector(".pcm-route-cost");
    var anchor = routeCost || leadPanel;
    if (!anchor || !anchor.parentNode) return;

    anchor.parentNode.insertBefore(createBrokerComparison(path), anchor.nextSibling);
  }

  function insertRouteCostBlock(path) {
    if (path === "/ottawa-to-victoria-movers/") {
      replaceOttawaVictoriaPricing(path);
      moveVictoriaOttawaPricingAfterQuote(path);
      return;
    }
    if (path === "/victoria-to-ottawa-movers/") {
      moveVictoriaOttawaPricingAfterQuote(path);
      return;
    }
    var config = ROUTE_COST_BLOCKS[path];
    if (path === "/montreal-to-calgary-movers/") {
      var existing = document.querySelector(".pcm-route-cost");
      var appMain = document.querySelector("#root > div main");
      if (existing && appMain && existing.parentNode !== appMain.parentNode) {
        appMain.parentNode.insertBefore(existing, appMain);
      }
      return;
    }
    if (!config || document.querySelector(".pcm-route-cost")) {
      return;
    }

    var leadPanel = document.querySelector(".pcm-lead-panel");
    if (!leadPanel || !leadPanel.parentNode) return;

    leadPanel.parentNode.insertBefore(createRouteCostBlock(config), leadPanel.nextSibling);
  }

  function normalizeMontrealEdmontonRouteContent(path) {
    if (path !== "/montreal-to-edmonton-movers/" && path !== "/edmonton-to-montreal-movers/") return;
    var root = document.getElementById("root");
    if (!root) return;
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    var node;
    while ((node = walker.nextNode())) {
      if (node.parentElement && node.parentElement.closest(".pcm-route-cost")) continue;
      node.nodeValue = node.nodeValue
        .replace(/7[–-]18 days/g, "7–19 days")
        .replace(/8[–-]18 days/g, "7–19 days")
        .replace(/8[–-]20 days/g, "7–19 days");
    }

    if (path !== "/montreal-to-edmonton-movers/") return;
    var faqHeading = Array.prototype.find.call(root.querySelectorAll("h2"), function (heading) {
      return (heading.textContent || "").trim() === "Frequently Asked Questions";
    });
    var faqSection = faqHeading && faqHeading.closest("section");
    var faqSchema = document.getElementById("faq-schema");
    if (!faqSection || !faqSchema) return;

    try {
      var schemaData = JSON.parse(faqSchema.textContent);
      if (schemaData["@type"] !== "FAQPage") return;
      schemaData.mainEntity = Array.prototype.map.call(faqSection.querySelectorAll("h3"), function (question) {
        var card = question.parentElement;
        var answer = card && card.querySelector("p");
        return {
          "@type": "Question",
          name: (question.textContent || "").trim(),
          acceptedAnswer: {
            "@type": "Answer",
            text: answer ? (answer.textContent || "").trim() : "",
          },
        };
      });
      faqSchema.textContent = JSON.stringify(schemaData);
    } catch (error) {
      // Leave the existing FAQ schema unchanged if it is not valid JSON.
    }
  }

  function syncOwnedRouteFaqSchema(path) {
    if (!["/halifax-to-toronto-movers/", "/toronto-to-halifax-movers/", "/ottawa-to-victoria-movers/"].includes(path)) return;
    var root = document.getElementById("root");
    if (!root) return;
    var faqHeading = Array.prototype.find.call(root.querySelectorAll("h2"), function (heading) {
      return (heading.textContent || "").trim() === "Frequently Asked Questions";
    });
    var faqSection = faqHeading && faqHeading.closest("section");
    if (!faqSection) return;
    var entries = Array.prototype.map.call(faqSection.querySelectorAll("h3"), function (question) {
      var card = question.parentElement;
      var answer = card && card.querySelector("p");
      return {
        "@type": "Question",
        name: (question.textContent || "").replace(/\s+/g, " ").trim(),
        acceptedAnswer: {
          "@type": "Answer",
          text: answer ? (answer.textContent || "").replace(/\s+/g, " ").trim() : "",
        },
      };
    });
    if (!entries.length) return;

    Array.prototype.forEach.call(document.querySelectorAll('script[type="application/ld+json"]'), function (script) {
      try {
        var data = JSON.parse(script.textContent);
        var faq = data && data["@type"] === "FAQPage"
          ? data
          : data && Array.isArray(data["@graph"])
            ? data["@graph"].find(function (node) { return node && node["@type"] === "FAQPage"; })
            : null;
        if (!faq) return;
        faq.mainEntity = entries;
        script.textContent = JSON.stringify(data);
      } catch (error) {
        // Preserve invalid or unrelated JSON-LD rather than changing it.
      }
    });
  }

  // Long-distance route FAQ contract: the single visible route FAQ is the
  // source of truth. Older prerenders sometimes serialized the homepage SEO
  // FAQ beside the route FAQ; remove only that explicitly marked generic block
  // and keep route-scoped content intact.
  function normalizeOwnedRouteFaqArchitecture(path) {
    if (!isLongDistanceRoutePath(path)) return true;

    var removedGeneric = false;
    Array.prototype.forEach.call(document.querySelectorAll(".pcm-local-seo"), function (section) {
      if (section.getAttribute("data-pcm-static-local-seo") === "/") {
        section.remove();
        removedGeneric = true;
      } else {
        section.classList.remove("pcm-local-seo");
        section.classList.add("pcm-route-support");
      }
    });
    if (removedGeneric) {
      var genericSchema = document.getElementById("pcm-faq-schema");
      if (genericSchema) genericSchema.remove();
    }

    var authoritativeStaticFaq = document.querySelector('[data-pcm-route-faq-static="1"]');
    if (authoritativeStaticFaq) {
      Array.prototype.forEach.call(document.querySelectorAll("h2"), function (heading) {
        if (!/Frequently Asked Questions|Frequently asked questions|\bFAQ\b/i.test((heading.textContent || "").replace(/\s+/g, " ").trim())) return;
        if (authoritativeStaticFaq.contains(heading)) return;
        var duplicateSection = heading.closest("section");
        if (duplicateSection) duplicateSection.remove();
      });
    }

    var headings = Array.prototype.filter.call(document.querySelectorAll("h2"), function (heading) {
      return /Frequently Asked Questions|Frequently asked questions|\bFAQ\b/i.test((heading.textContent || "").replace(/\s+/g, " ").trim());
    });
    if (headings.length !== 1) return false;
    var faqSection = headings[0].closest("section");
    var faqContainer = faqSection;
    if (!faqSection || !faqContainer) return false;
    var entries = Array.prototype.map.call(faqContainer.querySelectorAll("h3,h4,summary"), function (question) {
      if (!(headings[0].compareDocumentPosition(question) & Node.DOCUMENT_POSITION_FOLLOWING)) return null;
      var card = question.parentElement;
      var answer = card && card.querySelector("p");
      if (!answer) return null;
      return {
        "@type": "Question",
        name: (question.textContent || "").replace(/\s+/g, " ").trim(),
        acceptedAnswer: {
          "@type": "Answer",
          text: (answer.textContent || "").replace(/\s+/g, " ").trim(),
        },
      };
    }).filter(Boolean);
    if (!entries.length) return false;

    var matches = [];
    Array.prototype.forEach.call(document.querySelectorAll('script[type="application/ld+json"]'), function (script) {
      try {
        var data = JSON.parse(script.textContent);
        var nodes = [];
        var walk = function (value) {
          if (!value || typeof value !== "object") return;
          if (value["@type"] === "FAQPage") nodes.push(value);
          if (Array.isArray(value)) value.forEach(walk);
          else Object.keys(value).forEach(function (key) { walk(value[key]); });
        };
        walk(data);
        nodes.forEach(function (node) { matches.push({ script: script, data: data, node: node }); });
      } catch (error) {
        // Preserve invalid and unrelated structured data.
      }
    });

    if (!matches.length) {
      var schema = document.createElement("script");
      schema.type = "application/ld+json";
      schema.id = "faq-schema";
      schema.textContent = JSON.stringify({ "@context": "https://schema.org", "@type": "FAQPage", mainEntity: entries });
      document.head.appendChild(schema);
      return true;
    }
    if (matches.length !== 1) return false;
    matches[0].node.mainEntity = entries;
    matches[0].script.textContent = JSON.stringify(matches[0].data);
    return true;
  }

  function removeRouteCostBreakdown(path) {
    if (!["/toronto-to-edmonton-movers/", "/edmonton-to-toronto-movers/", "/montreal-to-edmonton-movers/", "/edmonton-to-montreal-movers/", "/edmonton-to-vancouver-movers/", "/toronto-to-montreal-movers/", "/montreal-to-toronto-movers/"].includes(path)) return true;
    var heading = Array.prototype.find.call(document.querySelectorAll("h2"), function (item) {
      if (path === "/edmonton-to-vancouver-movers/") return (item.textContent || "").trim() === "Edmonton to Vancouver Moving Cost Breakdown";
      return (item.textContent || "").trim() ===
        path.replace(/^\//, "").replace(/-movers\/$/, "").split("-").map(function (word) {
          return word.charAt(0).toUpperCase() + word.slice(1);
        }).join(" ") + " Moving Cost Breakdown";
    });
    if (!heading) return false;
    var section = heading.closest("section");
    if (section && !section.classList.contains("pcm-route-cost")) section.remove();
    return true;
  }

  function insertLeadPanel(config) {
    var path = normalizePath();
    if (path === "/" && homepageEstimateIsland && homepageEstimateIsland.isConnected) {
      return adoptHomepageEstimateIsland(homepageEstimateIsland);
    }
    if ((path === "/calgary-to-winnipeg-movers/" || path === "/winnipeg-to-calgary-movers/") && document.querySelector(".pcm-estimate")) {
      return true;
    }
    if (path === "/vancouver-to-winnipeg-movers/" || path === "/winnipeg-to-vancouver-movers/" || path === "/toronto-to-winnipeg-movers/" || path === "/winnipeg-to-toronto-movers/") {
      return true;
    }

    if (document.querySelector(".pcm-lead-panel")) {
      normalizeTorontoMontrealQuotePanel(path);
      normalizeOttawaVictoriaQuotePanel(path);
      if (path === "/montreal-to-calgary-movers/") {
        var existingPanel = document.querySelector(".pcm-lead-panel");
        var existingApp = document.querySelector("#root > div");
        var existingFooter = existingApp && existingApp.querySelector("footer");
        if (existingPanel && existingFooter) existingApp.insertBefore(existingPanel, existingFooter);
      }
      insertRouteCostBlock(normalizePath());
      insertTrustProofBlock(normalizePath());
      return true;
    }
    var root = document.getElementById("root");
    if (!root || !root.children.length) return false;

    normalizeLongDistanceTrustLanguage(normalizePath());
    var panel = createLeadPanel(config);
    if (path === "/montreal-to-calgary-movers/") {
      var routeApp = root.querySelector(":scope > div");
      if (routeApp && routeApp.querySelector("footer")) {
        routeApp.insertBefore(panel, routeApp.querySelector("footer"));
      } else {
        root.appendChild(panel);
      }
      enhanceRouteHeading(normalizePath());
      insertLocalSeoBlock(normalizePath());
      insertRouteCostBlock(normalizePath());
      return true;
    }
    var hero = root.querySelector("section");
    if (hero && hero.parentNode) {
      hero.parentNode.insertBefore(panel, hero.nextSibling);
    } else {
      root.insertBefore(panel, root.firstChild);
    }
    normalizeTorontoMontrealQuotePanel(path);
    enhanceRouteHeading(normalizePath());
    insertLocalSeoBlock(normalizePath());
    insertRouteCostBlock(normalizePath());
    insertPricingSummaryBlock(normalizePath());
    addCostGuideRoutes();
    addCostGuideIncludedLine();
    insertTrustProofBlock(normalizePath());
    insertBrokerComparison(normalizePath());
    enforceVancouverEdmontonTopOrder(normalizePath());
    normalizeOttawaVictoriaQuotePanel(normalizePath());
    moveVictoriaOttawaPricingAfterQuote(normalizePath());
    normalizeLongDistanceTrustLanguage(normalizePath());
    return true;
  }

  function enhanceFooterAddress() {
    if (document.querySelector(".pcm-footer-map-link")) return true;

    var addressSpan = Array.prototype.find.call(document.querySelectorAll("footer span"), function (span) {
      return /91\s+Golden\s+Dr/i.test(span.textContent || "");
    });

    if (!addressSpan) return false;

    var link = document.createElement("a");
    link.className = "pcm-footer-map-link";
    link.href = GOOGLE_MAPS_ADDRESS_URL;
    link.target = "_blank";
    link.rel = "noopener";
    link.setAttribute("aria-label", "Open Purely Canadian Movers address in Google Maps");
    link.innerHTML = "Unit 16-91 Golden Dr.<br>Coquitlam, BC V3K 6R2";

    addressSpan.textContent = "";
    addressSpan.appendChild(link);
    return true;
  }

  function enhanceFooterSupportLinks() {
    if (document.querySelector(".pcm-footer-support-links")) return true;

    var footer = document.querySelector("footer");
    if (!footer) return false;

    var columns = footer.querySelector("div");
    var support = document.createElement("div");
    support.className = "pcm-footer-support-links";
    support.innerHTML =
      "<h3>Customer Support</h3>" +
      '<a href="/company-proof/">Company Proof</a>' +
      '<a href="/privacy-policy/">Privacy Policy</a>' +
      '<a href="/terms/">Terms of Use</a>' +
      '<a href="/estimate-booking-policy/">Estimate & Booking Policy</a>' +
      '<a href="/claims-support/">Claims Support</a>' +
      '<a href="/valuation-coverage-protection/">Declared Value Protection</a>' +
      '<a href="/accessibility/">Accessibility</a>';

    if (columns) {
      columns.appendChild(support);
    } else {
      footer.appendChild(support);
    }
    return true;
  }

  function enhanceMontrealHubRouteLink(path) {
    if (path !== "/montreal-long-distance-movers/" && path !== "/long-distance-movers-montreal/") return true;

    var heading = Array.prototype.find.call(document.querySelectorAll("h3"), function (item) {
      return (item.textContent || "").replace(/\s+/g, " ").trim() === "Routes From Montreal";
    });
    var container = heading && heading.nextElementSibling;
    if (container && container.querySelector('a[href="/montreal-to-winnipeg-movers/"]')) return true;
    var template = container && container.querySelector("a[href]");
    if (!container || !template) return false;

    var link = template.cloneNode(true);
    link.href = "/montreal-to-winnipeg-movers/";
    link.setAttribute("data-pcm-montreal-winnipeg-link", "1");
    var label = link.querySelector("span") || link;
    label.textContent = "Montreal → Winnipeg";
    container.appendChild(link);
    return true;
  }

  function enhanceCalgaryHubRouteLink(path) {
    if (path !== "/calgary-long-distance-movers/") return true;
    var routeHeading = Array.prototype.find.call(document.querySelectorAll("h2, h3"), function (item) {
      return (item.textContent || "").replace(/\s+/g, " ").trim() === "Routes From Calgary";
    });
    var routeGrid = routeHeading && routeHeading.nextElementSibling;
    if (routeGrid && routeGrid.querySelector("a[href]")) {
      var routes = [
        ["/calgary-to-toronto-movers/", "Calgary → Toronto"],
        ["/calgary-to-vancouver-movers/", "Calgary → Vancouver"],
        ["/calgary-to-edmonton-movers/", "Calgary → Edmonton"],
        ["/calgary-to-montreal-movers/", "Calgary → Montreal"],
        ["/calgary-to-halifax-movers/", "Calgary → Halifax"],
        ["/calgary-to-winnipeg-movers/", "Calgary → Winnipeg"],
        ["/calgary-to-ottawa-movers/", "Calgary → Ottawa"],
      ];
      var template = routeGrid.querySelector("a[href]");
      routes.forEach(function (route) {
        if (routeGrid.querySelector('a[href="' + route[0] + '"]')) return;
        var link = template.cloneNode(true);
        link.href = route[0];
        var label = link.querySelector("span") || link;
        label.textContent = route[1];
        routeGrid.appendChild(link);
      });
      return true;
    }
    if (
      document.querySelector('[data-pcm-calgary-route-list="1"]') ||
      document.querySelector('#calgary-route-list-heading')
    ) return true;

    var main = document.querySelector("main");
    if (!main) return false;

    var section = document.createElement("section");
    section.className = "pcm-section";
    section.setAttribute("data-pcm-calgary-route-list", "1");
    section.setAttribute("aria-labelledby", "calgary-route-list-heading-live");
    section.innerHTML = '<h2 id="calgary-route-list-heading-live">Popular Calgary Moving Routes</h2><div class="pcm-links"><a href="/calgary-to-edmonton-movers/">Calgary to Edmonton Movers</a><a href="/calgary-to-vancouver-movers/">Calgary to Vancouver Movers</a><a href="/calgary-to-toronto-movers/">Calgary to Toronto Movers</a><a href="/calgary-to-montreal-movers/">Calgary to Montreal Movers</a><a href="/calgary-to-halifax-movers/">Calgary to Halifax Movers</a><a href="/calgary-to-winnipeg-movers/">Calgary to Winnipeg Movers</a><a href="/calgary-to-ottawa-movers/">Calgary to Ottawa Movers</a></div>';
    main.appendChild(section);
    return true;
  }

  function enhanceLongDistanceRouteLinks(path) {
    if (path !== "/long-distance/") return true;
    if (document.querySelector(".pcm-route-link-callout")) return true;

    var callout = Array.prototype.find.call(document.querySelectorAll("#root div, #root p"), function (node) {
      var text = (node.textContent || "").replace(/\s+/g, " ").trim();
      return /^Popular long-distance routes:/i.test(text) && /route-specific details and pricing/i.test(text);
    });

    if (!callout) return false;

    var routes = [
      ["Toronto", "/toronto-long-distance-movers/"],
      ["Vancouver", "/vancouver-long-distance-movers/"],
      ["Calgary", "/calgary-long-distance-movers/"],
      ["Edmonton", "/edmonton-long-distance-movers/"],
      ["Montreal", "/long-distance-movers-montreal/"],
      ["Ottawa", "/long-distance-movers-ottawa/"],
      ["Victoria", "/long-distance-movers-victoria/"],
      ["Halifax", "/halifax-long-distance-movers/"]
    ];

    callout.classList.add("pcm-route-link-callout");
    callout.innerHTML =
      "<strong>Popular long-distance routes:</strong> We specialize in moves to and from " +
      routes
        .map(function (route) {
          return '<a href="' + route[1] + '">' + route[0] + "</a>";
        })
        .join(", ") +
      ', and other major Canadian cities. Each destination page includes route-specific details, pricing guidance, transit expectations, and estimate support. See our <a href="/long-distance-moving-cost-canada/">Canada moving cost guide</a>.';

    return true;
  }

  function showContactSummary() {
    if (normalizePath() !== "/contact/") return;
    var details = getSavedEstimateDetails();
    if (!hasEstimateDetails(details)) return;

    try {
      if (!document.querySelector(".pcm-contact-summary")) {
        var summary = document.createElement("div");
        summary.className = "pcm-contact-summary";
        summary.innerHTML =
          "<strong>Estimate details saved</strong>" +
          "<div>" +
          [details.from && "From: " + details.from, details.to && "To: " + details.to, details.homeSize && "Size: " + details.homeSize, details.moveDate && "Date: " + details.moveDate]
            .filter(Boolean)
            .join(" | ") +
          "</div>";

        var root = document.getElementById("root");
        if (root && root.firstChild) root.insertBefore(summary, root.firstChild);
      }

      prefillContactForm(details);
    } catch (error) {
      // Ignore malformed saved data.
    }
  }

  function addContactFormReassurance() {
    if (normalizePath() !== "/contact/" || document.querySelector(".pcm-contact-form-reassurance")) return true;

    var submitButton = Array.prototype.find.call(document.querySelectorAll('button, input[type="submit"]'), function (button) {
      var text = (button.textContent || button.value || "").replace(/\s+/g, " ").trim();
      return /submit estimate request|get.*estimate|request.*quote/i.test(text);
    });

    if (!submitButton || !submitButton.parentNode) return false;

    var note = document.createElement("p");
    note.className = "pcm-contact-form-reassurance";
    note.textContent = "No spam. No pressure. Just your moving estimate. Questions? Call Purely Canadian Movers: 1-877-485-6683";
    submitButton.parentNode.insertBefore(note, submitButton.nextSibling);
    return true;
  }

  function findChatButton() {
    var direct = document.querySelector('button[aria-label="Open chat assistant"], button[aria-label="Open chat"]');
    if (direct) return direct;

    return Array.prototype.find.call(document.querySelectorAll("button, a"), function (element) {
      if (element.classList && element.classList.contains("pcm-chat-nudge")) return false;
      var label = [element.getAttribute("aria-label"), element.getAttribute("title"), element.textContent].filter(Boolean).join(" ");
      return /chat|assistant/i.test(label);
    });
  }

  function getChatNudgeCopy(path) {
    if (/^\/openai(?:\/|$)/.test(path)) return null;
    if (path === "/") {
      return {
        heading: "Questions about your move?",
        description: "Ask our AI Moving Assistant — instant answers, 24/7.",
      };
    }
    if (/canada-usa|bc-to-washington|(?:vancouver|seattle)-to-(?:seattle|vancouver|bellevue)-movers/.test(path)) {
      return {
        heading: "Moving between Canada and the USA?",
        description: "Ask about customs, paperwork and moving costs.",
      };
    }
    if (/^\/storage(?:\/|-)|-storage(?:\/|-)/.test(path)) {
      return {
        heading: "Need moving or storage advice?",
        description: "Get instant answers about your storage options.",
      };
    }
    if (/^\/packing(?:\/|-)|-packing(?:\/|-)/.test(path)) {
      return {
        heading: "Questions about packing?",
        description: "Ask about preparation, supplies and packing services.",
      };
    }
    if (/long-distance|cross-country|x-country/.test(path) || isLongDistanceRoutePath(path)) {
      return {
        heading: "Planning a long-distance move?",
        description: "Ask about costs, delivery times, packing and more.",
      };
    }
    return {
      heading: "Questions about your move?",
      description: "Ask our AI Moving Assistant — instant answers, 24/7.",
    };
  }

  function setChatNudgeCopy(nudge, copy) {
    var heading = nudge.querySelector(".pcm-chat-nudge__heading");
    var description = nudge.querySelector(".pcm-chat-nudge__description");
    if (!heading || !description) return;
    heading.textContent = copy.heading;
    description.textContent = copy.description;
    nudge.setAttribute("aria-label", copy.heading + " " + copy.description);
  }

  function prepareChatNudge(nudge, copy) {
    if (nudge.tagName === "BUTTON") {
      var group = document.createElement("div");
      group.className = nudge.className;
      if (nudge.hidden) group.hidden = true;
      if (nudge.hasAttribute("aria-hidden")) group.setAttribute("aria-hidden", nudge.getAttribute("aria-hidden"));
      if (nudge.hasAttribute("style")) group.setAttribute("style", nudge.getAttribute("style"));
      nudge.replaceWith(group);
      nudge = group;
    }

    if (!nudge.querySelector(".pcm-chat-nudge__open")) {
      nudge.innerHTML = '<button type="button" class="pcm-chat-nudge__open"><strong class="pcm-chat-nudge__heading"></strong><span class="pcm-chat-nudge__description"></span></button><button type="button" class="pcm-chat-nudge__dismiss" aria-label="Dismiss AI Moving Assistant invitation">×</button>';
      nudge.setAttribute("role", "group");
      var dismissButton = nudge.querySelector(".pcm-chat-nudge__dismiss");
      dismissButton.addEventListener("click", function (event) {
        event.preventDefault();
        event.stopPropagation();
        dismissChatNudge(nudge);
      });
    }
    setChatNudgeCopy(nudge, copy);
    return nudge;
  }

  function isChatNudgeDismissed() {
    try {
      return window.sessionStorage && window.sessionStorage.getItem("pcmChatNudgeDismissed") === "1";
    } catch (error) {
      return false;
    }
  }

  function dismissChatNudge(nudge) {
    if (nudge) {
      if (nudge._pcmNudgeSafeRevealCleanup) nudge._pcmNudgeSafeRevealCleanup();
      nudge.classList.remove("is-visible");
      nudge.setAttribute("aria-hidden", "true");
      nudge.hidden = true;
      nudge.style.display = "none";
    }
    try {
      if (window.sessionStorage) window.sessionStorage.setItem("pcmChatNudgeDismissed", "1");
    } catch (error) {
      // Ignore storage errors; hiding the current bubble is enough.
    }
  }

  function canShowChatNudge(nudge) {
    if (!nudge || !nudge.offsetWidth || !nudge.offsetHeight) return false;

    var style = window.getComputedStyle(nudge);
    var width = nudge.offsetWidth;
    var height = nudge.offsetHeight;
    var right = parseFloat(style.right);
    var bottom = parseFloat(style.bottom);
    var left = style.left !== "auto" ? parseFloat(style.left) : window.innerWidth - right - width;
    var top = style.top !== "auto" ? parseFloat(style.top) : window.innerHeight - bottom - height;
    var invitation = { left: left, top: top, right: left + width, bottom: top + height };
    var controls = document.querySelectorAll(
      "form input, form select, form textarea, form button, form a, " +
      ".pcm-sticky-cta a, .pcm-sticky-cta button, header a, header button"
    );

    for (var i = 0; i < controls.length; i += 1) {
      var control = controls[i];
      if (nudge.contains(control)) continue;
      var rect = control.getBoundingClientRect();
      if (!rect.width || !rect.height || window.getComputedStyle(control).visibility === "hidden") continue;
      if (invitation.left < rect.right && invitation.right > rect.left &&
          invitation.top < rect.bottom && invitation.bottom > rect.top) return false;
    }

    return true;
  }

  function bindChatNudgeSafeReveal(nudge) {
    if (nudge._pcmNudgeSafeRevealCleanup) return;

    var ready = false;
    var stopped = false;
    function cleanup() {
      if (stopped) return;
      stopped = true;
      window.clearTimeout(delayTimer);
      window.removeEventListener("scroll", tryReveal);
      window.removeEventListener("resize", tryReveal);
      nudge._pcmNudgeSafeRevealCleanup = null;
    }
    function tryReveal() {
      if (!ready || stopped) return;
      if (isChatNudgeDismissed()) {
        cleanup();
        return;
      }
      if (!canShowChatNudge(nudge)) return;
      cleanup();
      nudge.hidden = false;
      nudge.removeAttribute("aria-hidden");
      nudge.style.display = "";
      nudge.classList.add("is-visible");
    }

    var delayTimer = window.setTimeout(function () {
      ready = true;
      tryReveal();
    }, 6500);
    nudge._pcmNudgeSafeRevealCleanup = cleanup;
    window.addEventListener("scroll", tryReveal, { passive: true });
    window.addEventListener("resize", tryReveal);
  }

  function openChatFromNudge() {
    var chatButton = findChatButton();
    if (chatButton) chatButton.click();
  }

  function bindChatNudgeAutoHide(nudge) {
    var hideTimer;
    var wasVisible = false;
    function syncVisibility() {
      var visible = nudge.classList.contains("is-visible") && !nudge.hidden &&
        window.getComputedStyle(nudge).display !== "none";
      if (visible === wasVisible) return;
      wasVisible = visible;
      window.clearTimeout(hideTimer);
      if (visible) {
        hideTimer = window.setTimeout(function () {
          dismissChatNudge(nudge);
        }, 4000);
      }
    }
    new MutationObserver(syncVisibility).observe(nudge, {
      attributes: true,
      attributeFilter: ["class", "hidden", "style"]
    });
    syncVisibility();
  }

  function bindChatNudgeDismissal(chatButton) {
    if (!chatButton || chatButton.getAttribute("data-pcm-nudge-dismiss-bound")) return;
    chatButton.setAttribute("data-pcm-nudge-dismiss-bound", "1");
    chatButton.addEventListener("click", function () {
      dismissChatNudge(document.querySelector(".pcm-chat-nudge"));
    }, true);
  }

  function initChatNudge() {
    var copy = getChatNudgeCopy(normalizePath());
    if (!copy) return true;

    var chatButton = findChatButton();
    var existingNudge = document.querySelector(".pcm-chat-nudge");
    if (existingNudge) existingNudge = prepareChatNudge(existingNudge, copy);
    bindChatNudgeDismissal(chatButton);

    if (existingNudge) {
      if (isChatNudgeDismissed()) {
        dismissChatNudge(existingNudge);
      } else {
        existingNudge.hidden = false;
        existingNudge.setAttribute("aria-hidden", "true");
        existingNudge.style.display = "";
        existingNudge.classList.remove("is-visible");
      }

      if (!existingNudge.getAttribute("data-pcm-nudge-bound")) {
        existingNudge.setAttribute("data-pcm-nudge-bound", "1");
        bindChatNudgeAutoHide(existingNudge);
        bindChatNudgeSafeReveal(existingNudge);
        existingNudge.addEventListener("click", function (event) {
          if (event.target && event.target.closest && event.target.closest(".pcm-chat-nudge__dismiss")) return;
          dismissChatNudge(existingNudge);
          openChatFromNudge();
        });
      }

      return true;
    }

    if (isChatNudgeDismissed()) return true;
    if (!chatButton) return false;

    var nudge = document.createElement("div");
    nudge.className = "pcm-chat-nudge";
    nudge = prepareChatNudge(nudge, copy);
    nudge.setAttribute("aria-hidden", "true");

    nudge.addEventListener("click", function (event) {
      if (event.target && event.target.closest && event.target.closest(".pcm-chat-nudge__dismiss")) return;
      dismissChatNudge(nudge);
      openChatFromNudge();
    });

    document.body.appendChild(nudge);
    bindChatNudgeAutoHide(nudge);
    bindChatNudgeSafeReveal(nudge);
    return true;
  }

  function init() {
    installEstimateConversionTracking();
    forceStaticBlogNavigation();
    installHomepageEstimateIslandLifecycle();

    var path = normalizePath();
    normalizeOwnedRouteFaqArchitecture(path);
    if (isLongDistanceRoutePath(path)) {
      var faqAttempts = 0;
      var faqTimer = window.setInterval(function () {
        faqAttempts += 1;
        var faqReady = normalizeOwnedRouteFaqArchitecture(path);
        if ((faqReady && faqAttempts >= 20) || faqAttempts > 30) window.clearInterval(faqTimer);
      }, 250);
    }

    var config = getConfig(path);
    if (path === "/calgary-to-montreal-movers/") {
      var routeRoot = document.getElementById("root");
      var routePricing = routeRoot && routeRoot.querySelector(".pcm-route-cost");
      var routeApp = routeRoot && routeRoot.querySelector(":scope > div");
      if (routePricing && routeApp) routeRoot.insertBefore(routePricing, routeApp);
      return;
    }
    applyTitleOverride(path);
    normalizeLongDistanceTrustLanguage(path);
    syncOwnedRouteFaqSchema(path);
    if (path === "/calgary-to-montreal-movers/") {
      var calgaryPricing = document.querySelector(".pcm-route-cost");
      var calgaryRoot = document.getElementById("root");
      var calgaryApp = calgaryRoot && calgaryRoot.querySelector(":scope > div");
      if (calgaryPricing && calgaryRoot && calgaryApp && calgaryPricing.parentNode !== calgaryRoot) {
        calgaryRoot.insertBefore(calgaryPricing, calgaryApp);
      }
      return; // Preserve the static Calgary-to-Montreal route structure.
    }
    // Montreal-to-Calgary proceeds through the bounded route retries after hydration.

    var footerAttempts = 0;
    var footerTimer = window.setInterval(function () {
      footerAttempts += 1;
      var addressDone = enhanceFooterAddress();
      var supportDone = enhanceFooterSupportLinks();
      if ((addressDone && supportDone) || footerAttempts > 30) {
        window.clearInterval(footerTimer);
      }
    }, 250);

    var routeAttempts = 0;
    var routeTimer = window.setInterval(function () {
      routeAttempts += 1;
      var routeLinksDone = enhanceLongDistanceRouteLinks(path);
      var montrealHubLinkDone = enhanceMontrealHubRouteLink(path);
      var calgaryHubLinkDone = enhanceCalgaryHubRouteLink(path);
      if ((routeLinksDone && montrealHubLinkDone && calgaryHubLinkDone) || routeAttempts > 30) {
        window.clearInterval(routeTimer);
      }
    }, 250);

    if (path === "/long-distance-moving-cost-canada/") {
      var costGuideAttempts = 0;
      var costGuideTimer = window.setInterval(function () {
        costGuideAttempts += 1;
        var routesDone = addCostGuideRoutes();
        var popularRoutesDone = addCostGuidePopularRouteLinks();
        var dedupeDone = dedupeCalgaryWinnipegCostGuideRows();
        var noteDone = addCostGuideIncludedLine();
        var quoteRemoved = removeCostGuideBottomQuoteBlock();
        if ((routesDone && popularRoutesDone && dedupeDone && noteDone && quoteRemoved && costGuideAttempts >= 12) || costGuideAttempts > 30) {
          window.clearInterval(costGuideTimer);
        }
      }, 250);
    }

    var chatNudgeAttempts = 0;
    var chatNudgeTimer = window.setInterval(function () {
      chatNudgeAttempts += 1;
      if (initChatNudge() || chatNudgeAttempts > 30) {
        window.clearInterval(chatNudgeTimer);
      }
    }, 250);

    if (!config) {
      if (path === "/contact/") {
        var contactAttempts = 0;
        var contactTimer = window.setInterval(function () {
          contactAttempts += 1;
          showContactSummary();
          var reassuranceDone = addContactFormReassurance();
          enhanceExistingEstimateForms();
          if (reassuranceDone || contactAttempts > 30) {
            window.clearInterval(contactTimer);
          }
        }, 250);
      } else {
        showContactSummary();
        addContactFormReassurance();
        enhanceExistingEstimateForms();
      }
      return;
    }

    enhanceExistingEstimateForms();

    var attempts = 0;
    var timer = window.setInterval(function () {
      attempts += 1;
      normalizeLongDistanceTrustLanguage(path);
      normalizeMontrealEdmontonRouteContent(path);
      var leadReady = insertLeadPanel(config);
      syncOwnedRouteFaqSchema(path);
      var contentReady = ensurePortMoodyPageContent(path);
      if ((leadReady && contentReady && attempts >= 20) || attempts > 30) {
        enhanceExistingEstimateForms();
        removeRouteCostBreakdown(path);
        normalizeMontrealEdmontonRouteContent(path);
        syncOwnedRouteFaqSchema(path);
        window.clearInterval(timer);
      }
    }, 250);

    createStickyCta();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

  // Keep the homepage Facebook link and Organization sameAs synchronized with React.
  // Observers are limited to the React root and document head; writes are idempotent.
  function ensureFacebookSameAs() {
    if (window.location.pathname !== "/") return;
    var targetUrl = "https://www.facebook.com/PurelyCanadianMovers";
    ["pcm-org-graph", "local-business-schema"].forEach(function (id) {
      var script = document.getElementById(id);
      if (!script || !script.textContent) return;
      try {
        var data = JSON.parse(script.textContent);
        var organizations = Array.isArray(data["@graph"])
          ? data["@graph"].filter(function (node) {
              return node && node["@id"] === "https://purelycanadianmovers.com/#organization";
            })
          : [data];
        organizations.forEach(function (organization) {
          if (!organization || !Array.isArray(organization.sameAs)) return;
          if (organization.sameAs.indexOf(targetUrl) === -1) {
            organization.sameAs.push(targetUrl);
            script.textContent = JSON.stringify(data);
          }
        });
      } catch (_) {
        // Leave malformed or unrelated schema untouched; no new schema is created.
      }
    });
  }

  function ensureFacebookFooterLink() {
    if (window.location.pathname !== "/") return;
    var footer = document.querySelector("#root footer");
    if (!footer) return;
    var matches = Array.prototype.slice.call(
      footer.querySelectorAll('a[href="https://www.facebook.com/PurelyCanadianMovers"]')
    );
    var link = matches[0];
    matches.slice(1).forEach(function (duplicate) { duplicate.remove(); });
    if (link) return;
    var links = footer.querySelector("a[href^=\"https://share.google/\"]");
    var container = links && links.parentElement;
    if (!container) return;
    link = document.createElement("a");
    link.className = "font-body text-xs text-gray-500 hover:text-[#CC1A1A] transition-colors pcm-facebook-footer-link";
    link.href = "https://www.facebook.com/PurelyCanadianMovers";
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.setAttribute("aria-label", "Purely Canadian Movers on Facebook");
    link.textContent = "Facebook";
    container.appendChild(link);
  }

  function installFacebookEnhancement() {
    ensureFacebookSameAs();
    ensureFacebookFooterLink();
    var root = document.getElementById("root");
    if (root && !root.__pcmFacebookFooterObserver) {
      var rootObserver = new MutationObserver(function () {
        ensureFacebookFooterLink();
      });
      rootObserver.observe(root, { childList: true, subtree: true });
      root.__pcmFacebookFooterObserver = rootObserver;
    }
    if (document.head && !document.head.__pcmFacebookSchemaObserver) {
      var headObserver = new MutationObserver(function () {
        ensureFacebookSameAs();
      });
      headObserver.observe(document.head, { childList: true, subtree: true, characterData: true });
      document.head.__pcmFacebookSchemaObserver = headObserver;
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", installFacebookEnhancement, { once: true });
  } else {
    installFacebookEnhancement();
  }})();
