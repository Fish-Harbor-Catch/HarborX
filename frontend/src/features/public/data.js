import negomboTour from "../../negombo-fish-market-tour.jpg";
import negomboWet from "../../negombo-fish-market-wet.jpg";
import dimitriCoast from "../../pexels-dimitri-dim-380720-1802183.jpg";
import romanCoast from "../../pexels-roman-odintsov-6534202.jpg";

export const photos = [
  {
    src: "/public-home/images/matara-harbor.jpg",
    alt: "Colorful fishing boats moored in Matara harbor, Sri Lanka",
    title: "Fishing boats in Matara",
    location: "Matara, Southern coast",
    position: "50% 55%",
  },
  {
    src: "/public-home/images/arugam-coast.jpg",
    alt: "Fishing boats along the turquoise shore at Arugam Bay, Sri Lanka",
    title: "Boats on the shore",
    location: "Arugam Bay, Eastern coast",
    position: "50% 50%",
  },
  {
    src: "/public-home/images/fresh-catch.jpg",
    alt: "A display of fresh fish and seafood at a market",
    title: "Fresh from the sea",
    location: "Seafood market · illustrative",
    position: "50% 50%",
  },
  {
    src: "/public-home/images/stilt-fishermen.jpg",
    alt: "Sri Lankan stilt fishermen working above the ocean",
    title: "Traditional stilt fishing",
    location: "Sri Lanka, Southern coast",
    position: "50% 45%",
  },
];
// Preserve the original three hero photographs; other shared photos stay separate.
export const heroPhotos = [
  ...photos.slice(0, 3),
  {
    src: negomboTour,
    location: "Negombo fish market",
    position: "50% 55%",
  },
  {
    src: negomboWet,
    location: "Negombo wet fish market",
    position: "50% 50%",
  },
  {
    src: dimitriCoast,
    location: "Coastal shoreline · illustrative",
    position: "50% 50%",
  },
  {
    src: romanCoast,
    location: "Coastal shoreline · illustrative",
    position: "60% 50%",
  },
];
export const services = [
  {
    photo: "/public-home/images/fresh-catch.jpg",
    title: "Record a catch",
    text: "Sellers can enter the species, weight, harbor and boat details before submitting a catch for review.",
  },
  {
    photo: "/public-home/images/matara-harbor.jpg",
    title: "Run an auction",
    text: "Harbor officers can approve catches, start bidding rounds and confirm the result after the catch arrives.",
  },
  {
    photo: "/public-home/images/fish-market.jpg",
    title: "Browse lots and bid",
    text: "Buyers can compare available fish lots by species, weight and price. Verified buyers can bid during an open round.",
  },
  {
    photo: "/public-home/images/arugam-coast.jpg",
    title: "Verify landed catches",
    text: "A harbor officer checks a landed catch and records its actual weight before closing the auction.",
  },
  {
    photo: "/public-home/images/invoice-paperwork.jpg",
    title: "Track invoices and payments",
    text: "Sellers and winning buyers can see invoice balances and recorded payments for their lots.",
  },
  {
    photo: "/public-home/images/phone-by-the-sea.jpg",
    title: "Save drafts offline",
    text: "Sellers can save a catch draft when the connection drops and submit it after reconnecting.",
  },
];
export const workflow = [
  [
    "Create an account",
    "Sellers add boat details. Buyers need approval to bid.",
  ],
  [
    "Record the catch",
    "Sellers enter the species, weight and landing details.",
  ],
  ["Open an auction", "A harbor officer approves the catch and opens bidding."],
  ["Place a bid", "Verified buyers bid while the round is open."],
  ["Check the landed catch", "A harbor officer records the actual weight."],
  [
    "Confirm the winner",
    "The harbor officer closes the auction and confirms the result.",
  ],
  [
    "Pay and collect",
    "The winner checks their invoice and arranges pickup at the harbor.",
  ],
];

export const auctionQuestions = [
  [
    "How do I get verified to bid?",
    "Register as a buyer. A harbor manager must verify your account before you can place a bid.",
  ],
  [
    "How are bids priced?",
    "Bids are priced per kilogram. The first bid must meet the base price. A later bid must be at least the current highest bid plus the lot’s minimum increment.",
  ],
  [
    "Where can I check a lot I won?",
    "Open Won lots in your buyer workspace for auction results, then check Payments for your invoice and balance.",
  ],
];
