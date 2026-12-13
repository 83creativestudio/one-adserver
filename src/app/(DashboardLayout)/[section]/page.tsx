import ResourcePage from "@/app/components/adserver/ResourcePage";

export default async function SectionPage({params}:{params:Promise<{section:string}>}) {
  const {section}=await params;
  return <ResourcePage key={section} section={section}/>;
}
