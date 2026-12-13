import React from "react";
import { Link } from "react-router";
import { Brand, Icon } from "./Common.jsx";
export default function Footer({ marketplacePath }) {
  return (
    <footer className="site-footer">
      <div className="container footer-grid">
        <div className="footer-story">
          <Brand light />
          <p>Sri Lanka’s digital fish auction platform.</p>
        </div>
        <div>
          <h3>Explore HarborX</h3>
          <Link to="/about">About us</Link>
          <Link to="/services">Our services</Link>
          <Link to="/gallery">Life at the harbor</Link>
          <Link to="/how-it-works">How it works</Link>
        </div>
        <div>
          <h3>Marketplace</h3>
          <Link to={marketplacePath}>Browse auctions</Link>
          <Link to="/register">Create an account</Link>
          <Link to="/login">Sign in</Link>
        </div>
        <div>
          <h3>Let’s talk</h3>
          <p>Find help with accounts, verification, auctions and collection.</p>
          <Link to="/contact" className="footer-contact">
            Contact us <Icon name="ArrowUpRight" size={17} />
          </Link>
        </div>
      </div>
      <div className="container footer-bottom">
        <span>
          © {new Date().getFullYear()} HarborX. Fish Harbor Catch & Auction
          Management.
        </span>
        <div>
          <a href="/public-home/image-credits.html">Photo credits</a>
        </div>
      </div>
    </footer>
  );
}
