import { PRODUCTIVITY, type ProductivityFeature } from "../core/productivity";
import { ProductivityDemo } from "./ProductivityDemo";
import "./productivity.css";

/** PS 1.87: the few plain sentences under each feature's On and Off in Settings (what it does, how to use it, one
 *  example), and the demo, which only plays when "Watch how it works" is clicked. */
export function ProductivityExplainer({ id, failed }: { id: ProductivityFeature; failed?: boolean }) {
  const feature = PRODUCTIVITY[id];
  return <div className="productivity-choice">
    <p>{feature.what}</p>
    <p>{feature.how}</p>
    <p>{feature.example}</p>
    <ProductivityDemo feature={id} />
    <p><strong>When off.</strong> {feature.off}</p>
    {failed && <p role="alert">Could not save this choice. Try again.</p>}
  </div>;
}
