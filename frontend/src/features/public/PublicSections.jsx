import React from "react";
import { Link } from "react-router";
import { Icon, PageHeading } from "./components/Common.jsx";
import ServiceCard from "./components/ServiceCard.jsx";
import Workflow from "./components/Workflow.jsx";
import { auctionQuestions, photos, services } from "./data.js";

export function Services() {
  return (
    <div className="public-section soft-section">
      <div className="container">
        <PageHeading title="Services">
          Tools for sellers, buyers and harbor officers at every step of a fish
          auction.
        </PageHeading>
        <div className="services-grid">
          {services.map((service) => (
            <ServiceCard key={service.title} service={service} />
          ))}
        </div>
        <Link to="/how-it-works" className="text-link section-action">
          See how an auction works <Icon name="ArrowUpRight" size={18} />
        </Link>
      </div>
    </div>
  );
}

export function Gallery() {
  return (
    <div className="public-section container">
      <PageHeading title="Gallery">
        See the boats, fish markets and fishing traditions behind the day’s
        catch.
      </PageHeading>
      <div className="gallery-grid">
        {photos.map((photo) => (
          <figure className="gallery-photo" key={photo.src}>
            <img
              src={photo.src}
              alt={photo.alt}
              style={{ objectPosition: photo.position }}
            />
            <figcaption>
              <strong>{photo.title}</strong>
              <span>{photo.location}</span>
            </figcaption>
          </figure>
        ))}
      </div>
    </div>
  );
}

export function About() {
  return (
    <div className="public-section soft-section">
      <div className="container about-grid">
        <div className="about-copy">
          <PageHeading title="About Us">
            HarborX helps Sri Lanka’s fishing communities manage the journey
            from landing a catch to selling it at auction.
          </PageHeading>
          <h2>Who HarborX is for</h2>
          <ul>
            <li>
              <strong>Fishers and sellers</strong> can keep a record of what
              they land and sell.
            </li>
            <li>
              <strong>Buyers</strong> can see where a lot was landed and follow
              their bids and payments.
            </li>
            <li>
              <strong>Harbor officers</strong> can review catches and record
              auction outcomes.
            </li>
          </ul>
          <Link to="/gallery" className="text-link">
            Explore life at the harbor <Icon name="ArrowUpRight" size={18} />
          </Link>
        </div>
        <img
          className="about-photo"
          src="/public-home/images/stilt-fishermen.jpg"
          alt="Stilt fishermen along the Sri Lankan coast"
        />
      </div>
    </div>
  );
}

export function Contact({ marketplacePath }) {
  const email = import.meta.env.VITE_HARBORX_CONTACT_EMAIL?.trim();
  return (
    <div className="public-section soft-section">
      <div className="container">
        <PageHeading title="Contact Us">
          Find help with your HarborX account, buyer verification or collecting
          a catch.
        </PageHeading>
        <div className="contact-grid">
          <section className="contact-card">
            <h2>Harbor and auction enquiries</h2>
            <p>
              For questions about a specific lot, its verification or
              collection, speak with the auction officer at the harbor where the
              catch was landed. Have the lot reference handy if you have one.
            </p>
            {email && (
              <a className="text-link" href={`mailto:${email}`}>
                Email HarborX <Icon name="ArrowUpRight" size={18} />
              </a>
            )}
          </section>
          <section className="contact-card">
            <h2>Help with your account</h2>
            {auctionQuestions.map(([question, answer]) => (
              <details key={question}>
                <summary>{question}</summary>
                <p>{answer}</p>
              </details>
            ))}
            <Link to={marketplacePath} className="text-link">
              {marketplacePath === "/login"
                ? "Sign in to HarborX"
                : "Open marketplace"}{" "}
              <Icon name="ArrowUpRight" size={18} />
            </Link>
          </section>
        </div>
      </div>
    </div>
  );
}

export function HowItWorks() {
  return (
    <div className="public-section container">
      <PageHeading title="How It Works" />
      <Workflow />
      <Link to="/register" className="button section-action">
        Create an account <Icon name="ArrowUpRight" size={18} />
      </Link>
    </div>
  );
}
