import { Navigate, useParams } from "react-router";

/**
 * Where attaching a partner, editing an attachment and defining a subscription to attach used to
 * be. Callers and routes are edited on the gateway's own canvas now, so old links land there.
 */
export function RetiredGatewayPage() {
  const { id = "" } = useParams();
  return <Navigate to={`/api-gateways/${id}`} replace />;
}
