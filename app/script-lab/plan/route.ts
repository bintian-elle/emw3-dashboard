import { type NextRequest } from "next/server";
import { getVideoPlan, postVideoPlan } from "@/lib/script-lab-video-plan-route";

export const GET = (request: NextRequest) => getVideoPlan(request, "public");
export const POST = (request: NextRequest) => postVideoPlan(request, "public");
