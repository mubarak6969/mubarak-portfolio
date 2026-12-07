// Local static demo websites data — sourced directly from demo-websites/.
// Consumed by: script.js (Demo Websites grid on index.html).
// To add a new demo website later, append an entry to DEMO_WEBSITES.
(function (global) {
    'use strict';

    var DEMO_WEBSITES = [
        {
            id: 'school-demo',
            name: 'Greenfield Public School',
            category: 'School Website',
            description: 'A welcoming school website featuring class overviews, admission countdown, fee estimator, notices, and enquiry actions.',
            cover: 'images/demos/school-demo.png',
            url: 'demo-websites/school-demo.html'
        },
        {
            id: 'school-enquiry-system-demo',
            name: 'Maple Grove Demo School',
            category: 'School Enquiry System',
            description: 'A school admission enquiry portal with structured form validation and Google Sheets lead-logging workflow.',
            cover: 'images/demos/school-enquiry-system-demo.png',
            url: 'demo-websites/school-enquiry-system-demo/site/index.html'
        },
        {
            id: 'pearlcare-dental-website',
            name: 'PearlCare Dental & Implant Centre',
            category: 'Dental Clinic Website',
            description: 'A multi-section dental clinic website showcasing implantology, orthodontics, doctors, patient testimonials, and appointment booking.',
            cover: 'images/demos/pearlcare-dental-website.png',
            url: 'demo-websites/pearlcare-dental-website.html'
        },
        {
            id: 'dental-care-demo',
            name: 'Brightwell Dental Care',
            category: 'Dental Clinic Website',
            description: 'A clean dental clinic landing page highlighting treatments, patient-friendly care, and quick appointment booking.',
            cover: 'images/demos/dental-care-demo.png',
            url: 'demo-websites/dental-care-demo.html'
        },
        {
            id: 'physio-clinic-demo',
            name: 'MoveWell Physiotherapy Clinic',
            category: 'Healthcare & Clinic Website',
            description: 'A physiotherapy clinic showcase presenting rehabilitation services, specialist focus areas, and consultation booking.',
            cover: 'images/demos/physio-clinic-demo.png',
            url: 'demo-websites/physio-clinic-demo.html'
        },
        {
            id: 'beauty-parlour-demo',
            name: 'Velvet Rose Beauty Parlour',
            category: 'Beauty & Salon Website',
            description: 'A salon and beauty studio website featuring bridal packages, skincare treatments, pricing menu, and booking details.',
            cover: 'images/demos/beauty-parlour-demo.png',
            url: 'demo-websites/beauty-parlour-demo.html'
        },
        {
            id: 'cafe-demo',
            name: 'Pistachio & Pour Café',
            category: 'Café Website',
            description: 'An artisanal café website highlighting specialty brews, signature menu items, ambiance, and opening hours.',
            cover: 'images/demos/cafe-demo.png',
            url: 'demo-websites/cafe-demo.html'
        },
        {
            id: 'restaurant-demo',
            name: 'Saffron & Ember Restaurant',
            category: 'Restaurant Website',
            description: 'A dining website showcasing curated dishes, chef specials, table reservations, and restaurant location details.',
            cover: 'images/demos/restaurant-demo.png',
            url: 'demo-websites/restaurant-demo.html'
        },
        {
            id: 'zara-collections',
            name: 'Zara Collections',
            category: 'Fashion Boutique Website',
            description: 'A boutique fashion showcase with bilingual support, curated collections, lookbook highlights, and store contact.',
            cover: 'images/demos/zara-collections.png',
            url: 'demo-websites/zara-collections.html'
        },
        {
            id: 'mataji-fashion-demo',
            name: 'Mataji Fashion Tenkashi',
            category: 'Saree & Textile Website',
            description: 'A wholesale and retail saree storefront featuring traditional collections, catalog highlights, and direct enquiry links.',
            cover: 'images/demos/mataji-fashion-demo.png',
            url: 'demo-websites/mataji-fashion-demo.html'
        },
        {
            id: 'dress-shop-demo',
            name: 'Thread & Co. Clothing Shop',
            category: 'E-commerce & Apparel Website',
            description: 'A modern apparel storefront displaying seasonal outfits, category highlights, and shop contact details.',
            cover: 'images/demos/dress-shop-demo.png',
            url: 'demo-websites/dress-shop-demo.html'
        },
        {
            id: 'shopping-mall-demo',
            name: 'Orbit Square Mall',
            category: 'Business & Retail Website',
            description: 'A shopping mall directory website featuring retail stores, dining zones, entertainment, and visitor timings.',
            cover: 'images/demos/shopping-mall-demo.png',
            url: 'demo-websites/shopping-mall-demo.html'
        }
    ];

    global.PORTFOLIO_DEMO_WEBSITES = DEMO_WEBSITES;
})(typeof window !== 'undefined' ? window : this);
