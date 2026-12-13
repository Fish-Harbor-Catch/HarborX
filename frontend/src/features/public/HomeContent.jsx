import React from "react";
import { Link } from "react-router";
import HeroSlideshow from "./components/HeroSlideshow.jsx";
import { Icon } from "./components/Common.jsx";
import { useLanguage } from "./language.js";
import { auctionQuestions } from "./data.js";

export default function HomeContent({ marketplacePath }) {
  const { hero, language } = useLanguage();
  const entryPoints = [
    {
      icon: "Fish",
      title: "Browse auctions",
      text: "Compare catches by species, weight, and price. Verified buyers can bid during an open round.",
      link: "Open marketplace",
      to: marketplacePath,
    },
    {
      icon: "Anchor",
      title: "Sell your catch",
      text: "Record your landing, submit it for harbor review, and follow the auction result.",
      link: "Create an account",
      to: "/register",
    },
    {
      icon: "ShieldCheck",
      title: "Understand the process",
      text: "See how catches are checked, bids are accepted, and payments are recorded.",
      link: "How it works",
      to: "/how-it-works",
    },
  ];
  return (
    <>
      <HeroSlideshow>
        <h1 className={language !== "en" ? "translated-hero" : ""}>
          {hero[0]} {hero[1]} <em>{hero[2]}</em>
        </h1>
        <p>{hero[3]}</p>
        <div className="hero-actions">
          <Link to={marketplacePath} className="button">
            {hero[4]}
            <Icon name="ArrowUpRight" size={19} />
          </Link>
          <Link to="/register" className="button outline-light">
            {hero[5]}
            <Icon name="ArrowUpRight" size={19} />
          </Link>
        </div>
      </HeroSlideshow>
      <section
        className="section soft-section home-market"
        aria-labelledby="home-market-heading"
      >
        <div className="container">
          <h2 id="home-market-heading">At the fish auction</h2>
          <div className="market-entry-grid">
            {entryPoints.map(({ icon, title, text, link, to }) => (
              <div className="market-entry" key={title}>
                <span className="market-entry-icon">
                  <Icon name={icon} />
                </span>
                <h3>{title}</h3>
                <p>{text}</p>
                <Link className="text-link" to={to}>
                  {link} <Icon name="ArrowUpRight" size={18} />
                </Link>
              </div>
            ))}
          </div>
        </div>
      </section>
      <section className="section container intro-section">
        <div className="intro-photo">
          <img
            src="/public-home/images/arugam-coast.jpg"
            alt="Boats lined along the Sri Lankan coastline at Arugam Bay"
            loading="lazy"
          />
          <span className="photo-note">
            <Icon name="MapPin" size={16} />
            Arugam Bay, Sri Lanka
          </span>
        </div>
        <div className="intro-copy">
          <h2>
            Buy or sell the <em>day’s catch.</em>
          </h2>
          <p>
            Selling fish? Record your catch and follow the auction. Buying fish?
            Compare lots, place bids and track the ones you win.
          </p>
          <Link className="text-link" to="/services">
            Explore our services <Icon name="ArrowUpRight" size={19} />
          </Link>
        </div>
      </section>
      <section
        className="section soft-section home-questions"
        aria-labelledby="home-questions-heading"
      >
        <div className="container home-questions-grid">
          <div>
            <h2 id="home-questions-heading">Auction questions</h2>
            <Link className="text-link" to="/contact">
              Get help <Icon name="ArrowUpRight" size={18} />
            </Link>
          </div>
          <div className="question-list">
            {auctionQuestions.map(([question, answer]) => (
              <details key={question}>
                <summary>{question}</summary>
                <p>{answer}</p>
              </details>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}
