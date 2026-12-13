import { type NextRequest } from "next/server";
import { getVideoPlan, postVideoPlan } from "@/lib/script-lab-video-plan-route";

export const GET = (request: NextRequest) => getVideoPlan(request, "internal");
export const POST = (request: NextRequest) => postVideoPlan(request, "internal");
